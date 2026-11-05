// Baselines of approved accumulation and maintenance routines (accumulation_baseline, design D6 and decision B4).
// Track A keeps them and tells track B on every change; track B uses next_due_at as is.
import { and, desc, eq, gt, isNotNull, lte } from 'drizzle-orm';
import * as schema from '../db/schema';
import { stableId } from '../ids';
import { readAccumulationInput } from '../accumulation/accumulation-store';
import { accumulationRule, judgeMaintenance } from '../accumulation/judge-accumulation';
import { enqueue, payloadSchemas } from '../outbox/events';
import { approvedCondition, type Modification, type ProposalCondition } from '../proposal/conditions';
import type { DataMode, Db } from '../runtime-types';

const DAY = 86_400_000;
type ProposalRow = typeof schema.routineProposal.$inferSelect;
type ResponseRow = typeof schema.proposalResponse.$inferSelect;
type BaselineRow = typeof schema.accumulationBaseline.$inferSelect;

export const baselineIdFor = (proposalId: string, version: number, item: string) =>
  stableId(`baseline:${proposalId}:${version}:${item}`);

/** Creates the baseline when track B has registered an accumulation or maintenance routine. Commute has none. */
export async function createBaseline(tx: Db, proposal: ProposalRow, response: ResponseRow,
  routine: { routineRef: string; routineVersion: string }, now: Date) {
  const condition = approvedCondition(proposal.estimatedCondition as ProposalCondition,
    response.modification as Modification | null);
  if (condition.kind === 'commute' || !proposal.placeId) return null;
  const common = {
    subjectRef: proposal.subjectRef, vehicleRef: proposal.vehicleRef, dataMode: proposal.dataMode,
    proposalId: proposal.proposalId, proposalVersion: proposal.version, ...routine, placeId: proposal.placeId,
    state: 'active', updatedAt: now,
  };
  const row = condition.kind === 'accumulation'
    ? {
      ...common, id: baselineIdFor(proposal.proposalId, proposal.version, 'visit'), item: 'visit',
      baselineVisitId: condition.lastVisitId, baselineAt: new Date(condition.lastVisitAt), baselineOdometerKm: null,
      thresholdDays: condition.intervalDays, thresholdKm: null, thresholdSource: condition.thresholdSource ?? 'user',
      nextDueAt: condition.nextDueAt ? new Date(condition.nextDueAt) : null,
    }
    : {
      ...common, id: baselineIdFor(proposal.proposalId, proposal.version, condition.item), item: condition.item,
      baselineVisitId: condition.visitId, baselineAt: new Date(condition.baselineAt),
      baselineOdometerKm: condition.baselineOdometerKm,
      thresholdDays: Math.round((new Date(condition.dueByTimeAt).getTime() - new Date(condition.baselineAt).getTime()) / DAY),
      thresholdKm: condition.thresholdKm, thresholdSource: condition.thresholdSource,
      nextDueAt: new Date(condition.nextDueAt),
    };
  await tx.insert(schema.accumulationBaseline).values(row).onConflictDoNothing();
  return row.id;
}

/** New baseline visit for one baseline, or null when nothing newer counts (B4). */
async function newerBaseline(db: Db, baseline: BaselineRow, now: Date) {
  // Visits within 3 days of the baseline visit belong to the same bundle (overnight stays).
  const after = new Date(baseline.baselineAt.getTime() + accumulationRule.sameVisitDays * DAY);
  if (baseline.item === 'visit') {
    const [visit] = await db.select().from(schema.placeVisit)
      .where(and(eq(schema.placeVisit.subjectRef, baseline.subjectRef), eq(schema.placeVisit.dataMode, baseline.dataMode),
        eq(schema.placeVisit.placeId, baseline.placeId), gt(schema.placeVisit.arrivedAt, after),
        lte(schema.placeVisit.arrivedAt, now)))
      .orderBy(desc(schema.placeVisit.arrivedAt)).limit(1);
    if (!visit) return null;
    return { visitId: visit.id, baselineAt: visit.arrivedAt, baselineOdometerKm: null,
      nextDueAt: baseline.thresholdDays ? new Date(visit.arrivedAt.getTime() + baseline.thresholdDays * DAY) : null };
  }
  // Maintenance resets only with a newer visit that has an answer for the same item (D12: a shop visit alone does
  // not tell what was serviced).
  const input = await readAccumulationInput(db, baseline.subjectRef, baseline.dataMode as DataMode, now);
  const place = input.places.find((p) => p.placeId === baseline.placeId);
  const decision = place ? judgeMaintenance(input, place) : null;
  if (!decision || decision.item !== baseline.item || decision.visitId === baseline.baselineVisitId
    || decision.baselineAt <= after) return null;
  return { visitId: decision.visitId, baselineAt: decision.baselineAt,
    baselineOdometerKm: decision.baselineOdometer?.km ?? null, nextDueAt: decision.nextDueAt };
}

/**
 * Moves baselines to newer visits and queues `baseline_updated` for track B in the same transaction.
 * 🚧 Dormancy (twice the threshold without a visit) and the "keep reminding?" card are not done yet.
 */
export async function refreshBaselines(db: Db, subjectRef: string, dataMode: DataMode, now: Date) {
  const baselines = await db.select().from(schema.accumulationBaseline)
    .where(and(eq(schema.accumulationBaseline.subjectRef, subjectRef), eq(schema.accumulationBaseline.dataMode, dataMode),
      isNotNull(schema.accumulationBaseline.routineRef)));
  const updated = [];
  for (const baseline of baselines) {
    const next = await newerBaseline(db, baseline, now);
    if (!next) continue;
    const eventId = await db.transaction(async (tx) => {
      await tx.update(schema.accumulationBaseline).set({
        baselineVisitId: next.visitId, baselineAt: next.baselineAt, baselineOdometerKm: next.baselineOdometerKm,
        nextDueAt: next.nextDueAt, state: 'active', updatedAt: now,
      }).where(eq(schema.accumulationBaseline.id, baseline.id));
      const key = `baseline:${baseline.id}:${next.visitId}`;
      return enqueue(tx, {
        subjectRef, dataMode, eventType: 'baseline_updated', eventKey: key, aggregateRef: baseline.id,
        payload: {
          schema: payloadSchemas.baseline_updated, commandRef: key, updatedAt: now.toISOString(), userId: subjectRef, dataMode,
          routineRef: baseline.routineRef as string, routineVersion: baseline.routineVersion as string,
          item: baseline.item, placeId: baseline.placeId, baselineAt: next.baselineAt.toISOString(),
          baselineOdometerKm: next.baselineOdometerKm, thresholdDays: baseline.thresholdDays,
          thresholdKm: baseline.thresholdKm, thresholdSource: baseline.thresholdSource,
          nextDueAt: next.nextDueAt?.toISOString() ?? null, reason: 'new_visit',
        },
      }, now);
    });
    updated.push({ baselineId: baseline.id, item: baseline.item, ...next, eventId });
  }
  return updated;
}
