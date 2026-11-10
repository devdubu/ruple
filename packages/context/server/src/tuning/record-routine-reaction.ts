// Follows contracts/drafts/context-routine-reaction (unreviewed draft).
import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { routineReactions } from '../db/values';
import { type Clock, ContextError, type Db, type Principal, requestDigest } from '../runtime-types';

export type RoutineReactionKind = (typeof routineReactions)[number];

export interface RoutineReactionRequest {
  eventId: string;
  routineId: string;
  routineVersion?: number;
  reaction: RoutineReactionKind;
  occurredAt: string;
}
export interface RoutineReactionResult {
  eventId: string;
  /** False when the routine did not come from a track A proposal, as with a manually registered one. */
  matched: boolean;
  receivedAt: string;
}

const observedByVehicleOrServer = (kind: RoutineReactionKind) => kind.startsWith('execution_') && kind !== 'execution_skipped';

/** Stores what track B reports about an approved routine. A resent event returns its first result. */
export async function recordRoutineReaction(db: Db, principal: Principal, request: RoutineReactionRequest, clock: Clock):
  Promise<RoutineReactionResult> {
  const subjectRef = principal.userId;
  const occurredAt = new Date(request.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) throw new ContextError('INVALID_REQUEST', 'occurredAt is not a time');
  const digest = requestDigest(request);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`routine-reaction:${subjectRef}:${request.eventId}`}, 0))`);
    const [seen] = await tx.select().from(schema.evidenceIngestEvent)
      .where(and(eq(schema.evidenceIngestEvent.subjectRef, subjectRef), eq(schema.evidenceIngestEvent.eventRef, request.eventId)));
    if (seen) {
      if (seen.requestDigest !== digest) throw new ContextError('CONFLICT', 'eventId was already used for different content');
      return { eventId: request.eventId, matched: true, receivedAt: seen.receivedAt.toISOString() };
    }

    const receivedAt = clock.now();
    const [proposal] = await tx.select().from(schema.routineProposal)
      .where(and(eq(schema.routineProposal.subjectRef, subjectRef), eq(schema.routineProposal.approvedRoutineRef, request.routineId)))
      .orderBy(desc(schema.routineProposal.version)).limit(1);
    if (!proposal) return { eventId: request.eventId, matched: false, receivedAt: receivedAt.toISOString() };

    const evidenceId = randomUUID();
    await tx.insert(schema.evidence).values({
      id: evidenceId, subjectRef, vehicleRef: principal.vehicleId ?? null, deviceRef: principal.deviceId ?? null,
      dataMode: proposal.dataMode, dataOrigin: 'user_input', usageScope: 'allowed', kind: 'user_feedback', source: 'automation',
      basis: observedByVehicleOrServer(request.reaction) ? 'observed' : 'user_confirmed', status: 'present',
      placeId: proposal.placeId, receivedAt, observedAt: occurredAt,
    });
    await tx.insert(schema.userFeedback).values({
      evidenceId, feedbackKind: request.reaction, targetKind: 'routine', targetRef: request.routineId,
      targetVersion: request.routineVersion === undefined ? null : String(request.routineVersion),
    });
    await tx.insert(schema.evidenceIngestEvent).values({
      subjectRef, eventRef: request.eventId, requestDigest: digest, evidenceId, kind: 'user_feedback', result: 'created', receivedAt,
    });
    return { eventId: request.eventId, matched: true, receivedAt: receivedAt.toISOString() };
  });
}
