// Outbox worker (M3): claims due events with FOR UPDATE SKIP LOCKED, calls track B, and records the result.
// Retries after no response follow decision B2; track B is expected to answer the same commandRef with its first
// result, so sending again cannot register a routine twice.
import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import * as schema from '../db/schema';
import { applyRoutineAdjustment, createBaseline } from '../baseline/baselines';
import type { Clock, Db } from '../runtime-types';
import type { OutboxEventType, OutboxPayload } from './events';

export type DeliveryOutcome =
  | { outcome: 'succeeded'; routineRef?: string; routineVersion?: string }
  | { outcome: 'failed' | 'conflict'; reason: string };

/** Track B's side of the outbox. Throwing (timeout, network) means no answer. */
export interface AutomationClient {
  send(event: { eventType: OutboxEventType; eventKey: string; payload: OutboxPayload }): Promise<DeliveryOutcome>;
}

export const outboxRule = {
  /** Waits before each retry after no answer: 1 min, 5 min, 30 min, 2 h, 6 h (B2). */
  retryDelaysMin: [1, 5, 30, 120, 360],
  /** A claimed event that was never finished (the worker stopped) can be claimed again after this. */
  leaseMin: 5,
  batchSize: 10,
} as const;
const MAX_ATTEMPTS = outboxRule.retryDelaysMin.length + 1;
const MIN = 60_000;

type OutboxRow = typeof schema.outboxEvent.$inferSelect;

async function claim(db: Db, now: Date, limit: number): Promise<OutboxRow[]> {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(schema.outboxEvent)
      .where(and(inArray(schema.outboxEvent.status, ['pending', 'failed', 'sending']),
        lte(schema.outboxEvent.nextAttemptAt, now)))
      .orderBy(asc(schema.outboxEvent.createdAt)).limit(limit).for('update', { skipLocked: true });
    for (const row of rows) {
      row.attempts += 1;
      await tx.update(schema.outboxEvent)
        .set({ status: 'sending', attempts: row.attempts, nextAttemptAt: new Date(now.getTime() + outboxRule.leaseMin * MIN) })
        .where(eq(schema.outboxEvent.id, row.id));
    }
    return rows;
  });
}

/**
 * Applies track B's answer to an approval request. Every response still waiting on this request takes the new state:
 * after six silent tries the user may approve again, which waits on the same request (R1).
 */
async function applyApproval(tx: Db, event: OutboxRow, result: DeliveryOutcome | null, dead: boolean, now: Date) {
  const waiting = (await tx.select().from(schema.proposalResponse)
    .where(eq(schema.proposalResponse.approvalRequestRef, event.id)).for('update'))
    .filter((r) => r.approvalState === 'pending' || r.approvalState === 'unknown');
  // A later answer does not overwrite a final one.
  if (!waiting.length) return;
  const setAll = (values: Partial<typeof schema.proposalResponse.$inferInsert>) => tx.update(schema.proposalResponse)
    .set({ approvalStateAt: now, ...values })
    .where(inArray(schema.proposalResponse.id, waiting.map((r) => r.id)));

  if (!result) {
    await setAll({ approvalState: 'unknown',
      approvalDetail: dead ? { reason: `no answer after ${MAX_ATTEMPTS} tries; approving again resends this request` } : null });
    return;
  }
  if (result.outcome !== 'succeeded') {
    // B3: keep the reason; the proposal stays `proposed` so the user can approve again.
    await setAll({ approvalState: result.outcome, approvalDetail: { reason: result.reason } });
    return;
  }
  const routine = { routineRef: result.routineRef ?? '', routineVersion: result.routineVersion ?? '' };
  if (!routine.routineRef || !routine.routineVersion) {
    await setAll({ approvalState: 'unknown', approvalDetail: { reason: 'success without routine ID and version' } });
    return;
  }
  const first = waiting.find((r) => r.id === event.aggregateRef) ?? waiting[0];
  // Only a proposal still waiting for its answer becomes approved (review #7).
  const adjusting = event.eventType === 'routine_adjustment_requested';
  const [proposal] = await tx.update(schema.routineProposal)
    // An adjustment changes the routine the base proposal already points to, so reactions keep finding that proposal.
    .set(adjusting ? { status: 'approved', baseRoutineVersion: routine.routineVersion }
      : { status: 'approved', approvedRoutineRef: routine.routineRef, approvedRoutineVersion: routine.routineVersion })
    .where(and(eq(schema.routineProposal.proposalId, first.proposalId),
      eq(schema.routineProposal.version, first.version), eq(schema.routineProposal.status, 'proposed')))
    .returning();
  if (!proposal) {
    // 🚧 Track B registered a routine for a proposal that changed meanwhile; the routine IDs are kept for follow-up.
    await setAll({ approvalState: 'conflict',
      approvalDetail: { reason: 'proposal changed while waiting for track B', ...routine } });
    return;
  }
  await setAll({ approvalState: 'succeeded', approvalDetail: routine });
  if (adjusting) await applyRoutineAdjustment(tx, proposal, first, routine, now);
  else await createBaseline(tx, proposal, first, routine, now);
}

/**
 * Records the result, but only while this worker still holds the event (same attempt, still `sending`): after the
 * lease another worker may have taken it and finished first (review #1). Returns false when the result was dropped.
 */
async function finish(db: Db, event: OutboxRow, result: DeliveryOutcome | null, error: string | null, now: Date) {
  return db.transaction(async (tx) => {
    const held = and(eq(schema.outboxEvent.id, event.id), eq(schema.outboxEvent.status, 'sending'),
      eq(schema.outboxEvent.attempts, event.attempts));
    const dead = !result && event.attempts >= MAX_ATTEMPTS;
    const updated = result
      // Track B answered, so delivery is over even when it said failed or conflict.
      ? await tx.update(schema.outboxEvent).set({ status: 'delivered', deliveredAt: now, nextAttemptAt: null,
        lastError: result.outcome === 'succeeded' ? null : `${result.outcome}: ${result.reason}` }).where(held).returning()
      : await tx.update(schema.outboxEvent).set({
        status: dead ? 'dead' : 'failed', lastError: error,
        nextAttemptAt: dead ? null : new Date(now.getTime() + outboxRule.retryDelaysMin[event.attempts - 1] * MIN),
      }).where(held).returning();
    if (!updated.length) return false;
    if (event.eventType === 'routine_approval_requested' || event.eventType === 'routine_adjustment_requested') await applyApproval(tx, event, result, dead, now);
    return true;
  });
}

/** Delivers the events that are due now. Returns what happened to each. */
export async function deliverDue(db: Db, client: AutomationClient, clock: Clock, limit: number = outboxRule.batchSize) {
  const claimed = await claim(db, clock.now(), limit);
  const results = [];
  for (const event of claimed) {
    let result: DeliveryOutcome | null = null;
    let error: string | null = null;
    try {
      result = await client.send({ eventType: event.eventType as OutboxEventType, eventKey: event.eventKey,
        payload: event.payload as OutboxPayload });
    } catch (e) {
      error = e instanceof Error ? e.message : 'no answer from track B';
    }
    // One event that cannot be recorded does not stop the rest of the batch (review #1).
    let recorded: boolean | 'error' = false;
    try {
      recorded = await finish(db, event, result, error, clock.now());
    } catch (e) {
      recorded = 'error';
      error = e instanceof Error ? e.message : 'could not record the result';
    }
    results.push({ eventId: event.id, eventType: event.eventType, attempts: event.attempts,
      outcome: recorded === 'error' ? 'record_failed' : recorded ? result?.outcome ?? 'no_answer' : 'taken_over', error });
  }
  return results;
}
