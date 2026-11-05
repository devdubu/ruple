// Outbox worker (M3): claims due events with FOR UPDATE SKIP LOCKED, calls track B, and records the result.
// Retries after no response follow decision B2; track B is expected to answer the same commandRef with its first
// result, so sending again cannot register a routine twice.
import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createBaseline } from '../baseline/baselines';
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

/** Applies track B's answer to an approval request: response state, proposal status, and the baseline. */
async function applyApproval(tx: Db, event: OutboxRow, result: DeliveryOutcome | null, now: Date) {
  const [response] = await tx.select().from(schema.proposalResponse)
    .where(eq(schema.proposalResponse.id, event.aggregateRef)).for('update');
  // Only an approval still in flight takes a new state; a later answer does not overwrite a final one.
  if (!response || !['pending', 'unknown'].includes(response.approvalState ?? '')) return;
  if (!result) {
    await tx.update(schema.proposalResponse).set({ approvalState: 'unknown', approvalStateAt: now })
      .where(eq(schema.proposalResponse.id, response.id));
    return;
  }
  if (result.outcome !== 'succeeded') {
    // B3: keep the reason; the proposal stays `proposed` so the user can approve again.
    await tx.update(schema.proposalResponse)
      .set({ approvalState: result.outcome, approvalStateAt: now, approvalDetail: { reason: result.reason } })
      .where(eq(schema.proposalResponse.id, response.id));
    return;
  }
  const routine = { routineRef: result.routineRef ?? '', routineVersion: result.routineVersion ?? '' };
  if (!routine.routineRef || !routine.routineVersion) {
    await tx.update(schema.proposalResponse).set({ approvalState: 'unknown', approvalStateAt: now,
      approvalDetail: { reason: 'success without routine ID and version' } }).where(eq(schema.proposalResponse.id, response.id));
    return;
  }
  await tx.update(schema.proposalResponse)
    .set({ approvalState: 'succeeded', approvalStateAt: now, approvalDetail: routine })
    .where(eq(schema.proposalResponse.id, response.id));
  const [proposal] = await tx.update(schema.routineProposal)
    .set({ status: 'approved', approvedRoutineRef: routine.routineRef, approvedRoutineVersion: routine.routineVersion })
    .where(and(eq(schema.routineProposal.proposalId, response.proposalId),
      eq(schema.routineProposal.version, response.version)))
    .returning();
  if (proposal) await createBaseline(tx, proposal, response, routine, now);
}

async function finish(db: Db, event: OutboxRow, result: DeliveryOutcome | null, error: string | null, now: Date) {
  await db.transaction(async (tx) => {
    if (result) {
      // Track B answered, so delivery is over even when it said failed or conflict.
      await tx.update(schema.outboxEvent).set({ status: 'delivered', deliveredAt: now, nextAttemptAt: null,
        lastError: result.outcome === 'succeeded' ? null : `${result.outcome}: ${result.reason}` })
        .where(eq(schema.outboxEvent.id, event.id));
    } else {
      const dead = event.attempts >= MAX_ATTEMPTS;
      await tx.update(schema.outboxEvent).set({
        status: dead ? 'dead' : 'failed', lastError: error,
        nextAttemptAt: dead ? null : new Date(now.getTime() + outboxRule.retryDelaysMin[event.attempts - 1] * MIN),
      }).where(eq(schema.outboxEvent.id, event.id));
    }
    if (event.eventType === 'routine_approval_requested') await applyApproval(tx, event, result, now);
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
    await finish(db, event, result, error, clock.now());
    results.push({ eventId: event.id, eventType: event.eventType, attempts: event.attempts,
      outcome: result?.outcome ?? 'no_answer', error });
  }
  return results;
}
