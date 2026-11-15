// Events track A sends to track B (outbox_event). Payload shapes are track A's proposal to track B (B1, 🚧 not yet
// confirmed by track B). Each event is written in the same transaction as the change that caused it (M3).
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { stableId } from '../ids';
import { deliverableDueAt, type ProposalCondition } from '../proposal/conditions';
import type { DataMode, Db } from '../runtime-types';

export const payloadSchemas = {
  routine_approval_requested: 'ruple.context.routine-approval-request/0.1-draft',
  baseline_updated: 'ruple.context.baseline-updated/0.1-draft',
  routine_adjustment_requested: 'ruple.context.routine-adjustment-request/0.1-draft',
} as const;
export type OutboxEventType = keyof typeof payloadSchemas;

export interface ApprovalRequestPayload {
  schema: (typeof payloadSchemas)['routine_approval_requested'];
  /** Track B's duplicate-prevention key; the same key must give the first result again. */
  commandRef: string;
  requestedAt: string;
  /** Server-verified user (platform-http principal.userId); 🚧 common ID format not decided. */
  userId: string;
  vehicleId: string | null;
  dataMode: DataMode;
  proposal: { proposalId: string; version: number; routineKind: string; mode: string; responseId: string;
    response: 'approved' | 'approved_modified' };
  /** Copy of the place: track B keeps its own copy when it registers the routine. */
  place: { placeId: string; name: string | null; address: string | null; latitude: number | null;
    longitude: number | null; poiId: string | null; poiSubId: string | null; poiProvider: string | null } | null;
  condition: ConditionForB;
  explanation: string | null;
  includesSynthetic: boolean;
}

export interface BaselineUpdatedPayload {
  schema: (typeof payloadSchemas)['baseline_updated'];
  commandRef: string;
  updatedAt: string;
  userId: string;
  dataMode: DataMode;
  routineRef: string;
  routineVersion: string;
  item: string;
  placeId: string;
  baselineAt: string;
  baselineOdometerKm: number | null;
  thresholdDays: number | null;
  thresholdKm: number | null;
  thresholdSource: string;
  /** Track B uses this as is and does not recompute it. */
  nextDueAt: string | null;
  reason: 'new_visit';
}

export type RoutineSchedule =
  | { type: 'weekly'; tz: 'Asia/Seoul'; days: number[]; time: string }
  | { type: 'once'; at: string };

/** Changes the schedule of a routine track B already holds, through its routine update API. */
export interface RoutineAdjustmentPayload {
  schema: (typeof payloadSchemas)['routine_adjustment_requested'];
  commandRef: string;
  requestedAt: string;
  userId: string;
  dataMode: DataMode;
  routineRef: string;
  seenVersion: number;
  schedule: RoutineSchedule;
  changeNote: string;
}

export type OutboxPayload = ApprovalRequestPayload | BaselineUpdatedPayload | RoutineAdjustmentPayload;

/** The schedule track B runs for an approved condition. */
export function scheduleFor(condition: ProposalCondition, at: Date): RoutineSchedule | null {
  if (condition.kind === 'commute') {
    return condition.departure ? { type: 'weekly', tz: 'Asia/Seoul', days: condition.weekdays, time: condition.departure } : null;
  }
  if (condition.kind === 'accumulation' && condition.nextDueAt) {
    return { type: 'once', at: deliverableDueAt(new Date(condition.nextDueAt), at).toISOString() };
  }
  return null;
}

/** The approved condition as track B needs it; track A's own judgment details stay in track A. */
/**
 * "When the user leaves this place": the shape proposed for track B's `state.when` (proposal P1, 🚧 not yet accepted),
 * so track B can copy it as it is. `placeId` is track A's; track A sees the exit (collector geofence EXIT).
 */
export interface LeavingWhen { metric: 'left_place'; placeId: string; weekdays: number[]; between: [string, string] }

export type ConditionForB =
  | { kind: 'commute'; weekdays: number[]; departureLocalTime: string | null; timeZone: 'Asia/Seoul'; when?: LeavingWhen }
  | { kind: 'accumulation'; intervalDays: number | null; thresholdSource: 'history' | 'user' | null; lastVisitAt: string;
    nextDueAt: string | null; timeZone: 'Asia/Seoul' }
  | { kind: 'maintenance'; item: 'engine_oil'; baselineAt: string; baselineOdometerKm: number | null; thresholdKm: number;
    thresholdMonths: number; thresholdSource: 'official'; source: string; nextDueAt: string; timeZone: 'Asia/Seoul' };

export function conditionForB(c: ProposalCondition, now: Date): ConditionForB {
  if (c.kind === 'commute') {
    const when: LeavingWhen | null = c.departure === null && c.leaving
      ? { metric: 'left_place', placeId: c.leaving.placeId, weekdays: c.weekdays, between: c.leaving.between } : null;
    return { kind: c.kind, weekdays: c.weekdays, departureLocalTime: c.departure, timeZone: c.timeZone, ...(when ? { when } : {}) };
  }
  if (c.kind === 'accumulation') {
    return { kind: c.kind, intervalDays: c.intervalDays, thresholdSource: c.thresholdSource, lastVisitAt: c.lastVisitAt,
      nextDueAt: c.nextDueAt ? deliverableDueAt(new Date(c.nextDueAt), now).toISOString() : null, timeZone: c.timeZone };
  }
  return { kind: c.kind, item: c.item, baselineAt: c.baselineAt, baselineOdometerKm: c.baselineOdometerKm,
    thresholdKm: c.thresholdKm, thresholdMonths: c.thresholdMonths, thresholdSource: c.thresholdSource, source: c.source,
    nextDueAt: deliverableDueAt(new Date(c.nextDueAt), now).toISOString(), timeZone: c.timeZone };
}

/** Writes one event. The same event key is written once; returns the event ID. */
export async function enqueue(tx: Db, event: {
  subjectRef: string; dataMode: DataMode; eventType: OutboxEventType; eventKey: string; aggregateRef: string;
  payload: OutboxPayload;
}, now: Date): Promise<string> {
  const id = stableId(`outbox:${event.eventKey}`);
  await tx.insert(schema.outboxEvent).values({
    id, ...event, target: 'automation', status: 'pending', attempts: 0, nextAttemptAt: now, createdAt: now,
  }).onConflictDoNothing();
  return id;
}

export async function placeCopy(tx: Db, placeId: string | null): Promise<ApprovalRequestPayload['place']> {
  if (!placeId) return null;
  const [p] = await tx.select().from(schema.place).where(eq(schema.place.id, placeId));
  if (!p) return null;
  return { placeId: p.id, name: p.name, address: p.address, latitude: p.latitude, longitude: p.longitude,
    poiId: p.poiId, poiSubId: p.poiSubId, poiProvider: p.poiProvider };
}
