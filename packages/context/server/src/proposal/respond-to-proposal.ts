// Follows contracts/drafts/context-proposal-response (unreviewed draft).
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { conditionForB, enqueue, payloadSchemas, placeCopy, scheduleFor } from '../outbox/events';
import { postponeDays } from '../tuning/derive-tuning';
import { type Clock, ContextError, type DataMode, type Db, type Principal, requestDigest } from '../runtime-types';
import { approvedCondition, type Modification, type ProposalCondition } from './conditions';

export type { Modification };

type ResponseKind = 'approved' | 'approved_modified' | 'rejected' | 'postponed';
type ApprovalState = 'pending' | 'succeeded' | 'failed' | 'conflict' | 'unknown';

export interface ResponseRequest {
  commandId: string;
  version: number;
  response: ResponseKind;
  modification?: Modification;
}

export interface ResponseResult {
  responseId: string;
  proposalId: string;
  version: number;
  response: ResponseKind;
  modification: Modification | null;
  respondedAt: string;
  proposalStatus: string;
  approval: { state: ApprovalState; updatedAt: string } | null;
}

type ResponseRow = typeof schema.proposalResponse.$inferSelect;
const isApproval = (response: string) => response === 'approved' || response === 'approved_modified';
const sameWeekdays = (a: number[], b: number[]) => [...a].sort().join() === [...b].sort().join();
const DAY = 86_400_000;
/** Interval the user may pick on an ask card (D6 range). */
const INTERVAL_RANGE = { min: 14, max: 365 } as const;

/** Checks the change against the proposal's kind. Throws INVALID_REQUEST when it does not fit. */
function checkChange(condition: ProposalCondition, response: ResponseKind, change: Modification | undefined) {
  const invalid = (message: string) => new ContextError('INVALID_REQUEST', message);
  if (condition.kind === 'commute') {
    if (change?.intervalDays !== undefined) throw invalid('commute proposals have no interval');
    // A confirm proposal has no time yet, so any approval must bring one, unless it offers leaving home instead.
    if (isApproval(response) && condition.departure === null && !condition.leaving && !change?.departureLocalTime) {
      throw invalid('confirm proposals need a departure time (approved_modified)');
    }
    // After repeated skips there is no better value to suggest: agreeing only makes sense with a change.
    if (response === 'approved' && condition.adjustment && condition.adjustment.reason !== 'drift') {
      throw invalid('this adjustment needs the changed time or days (approved_modified)');
    }
    if (change) {
      const timeSame = change.departureLocalTime === undefined || change.departureLocalTime === condition.departure;
      const daysSame = change.weekdays === undefined || sameWeekdays(change.weekdays, condition.weekdays);
      if (timeSame && daysSame) throw invalid('modification does not change the proposal');
    }
    return;
  }
  if (change && (change.departureLocalTime !== undefined || change.weekdays !== undefined)) {
    throw invalid('only commute proposals have a departure time and weekdays');
  }
  if (condition.kind === 'maintenance') {
    // 1st prototype: the official threshold is approved as it is.
    if (change) throw invalid('maintenance proposals are approved without changes');
    return;
  }
  // An ask card without a recorded interval needs the user's choice.
  if (isApproval(response) && condition.intervalDays === null && change?.intervalDays === undefined) {
    throw invalid('ask proposals without a recorded interval need intervalDays (approved_modified)');
  }
  if (change) {
    const days = change.intervalDays;
    if (days === undefined || !Number.isInteger(days) || days < INTERVAL_RANGE.min || days > INTERVAL_RANGE.max) {
      throw invalid(`intervalDays must be a whole number from ${INTERVAL_RANGE.min} to ${INTERVAL_RANGE.max}`);
    }
    if (days === condition.intervalDays) throw invalid('modification does not change the proposal');
  }
}

function toResult(row: ResponseRow, proposalStatus: string): ResponseResult {
  return {
    responseId: row.id,
    proposalId: row.proposalId,
    version: row.version,
    response: row.response as ResponseKind,
    modification: (row.modification as Modification | null) ?? null,
    respondedAt: row.respondedAt.toISOString(),
    proposalStatus,
    approval: row.approvalState && row.approvalStateAt
      ? { state: row.approvalState as ApprovalState, updatedAt: row.approvalStateAt.toISOString() }
      : null,
  };
}

/**
 * Records the user's answer to the latest version of a proposal.
 * Approval records `pending` and queues the registration request for track B (outbox, M3). Postponing hides the
 * proposal for 30 days (M7).
 */
export async function respondToProposal(
  db: Db, principal: Principal, proposalId: string, request: ResponseRequest, clock: Clock,
): Promise<ResponseResult> {
  const subjectRef = principal.userId;
  const digest = requestDigest({ proposalId, request });

  return db.transaction(async (tx) => {
    // Lock the subject's proposal rows so two answers to the same proposal are handled one at a time.
    const versions = await tx.select().from(schema.routineProposal)
      .where(and(eq(schema.routineProposal.subjectRef, subjectRef), eq(schema.routineProposal.proposalId, proposalId)))
      .orderBy(desc(schema.routineProposal.version)).for('update');
    const latest = versions[0];

    const [seen] = await tx.select().from(schema.proposalResponse)
      .where(and(eq(schema.proposalResponse.subjectRef, subjectRef), eq(schema.proposalResponse.commandRef, request.commandId)));
    if (seen) {
      if (seen.requestDigest !== digest) throw new ContextError('CONFLICT', 'commandId was already used for a different answer');
      const answered = versions.find((v) => v.version === seen.version);
      return toResult(seen, answered?.status ?? 'proposed');
    }

    if (!latest) throw new ContextError('NOT_FOUND', 'proposal not found');
    if (request.version !== latest.version) throw new ContextError('CONFLICT', 'proposal has a newer version');
    if (latest.status !== 'proposed') throw new ContextError('CONFLICT', 'proposal is no longer waiting for an answer');
    const inFlight = await tx.select({ response: schema.proposalResponse, event: schema.outboxEvent })
      .from(schema.proposalResponse)
      // approval_request_ref is text; compare the event's uuid as text.
      .leftJoin(schema.outboxEvent, eq(sql`${schema.outboxEvent.id}::text`, schema.proposalResponse.approvalRequestRef))
      .where(and(eq(schema.proposalResponse.proposalId, proposalId), eq(schema.proposalResponse.version, latest.version),
        inArray(schema.proposalResponse.approvalState, ['pending', 'unknown'])));
    // R1: a request that got no answer after every retry may be approved again. The same request (same commandRef)
    // is sent again, so a routine track B may already have registered is not created twice.
    const stuck = inFlight.find((r) => r.event?.status === 'dead');
    if (inFlight.length && !stuck) {
      throw new ContextError('CONFLICT', 'an approval for this proposal is still being processed');
    }

    const condition = latest.estimatedCondition as ProposalCondition;
    const modified = request.response === 'approved_modified';
    // The schema already ties `modification` to approved_modified; repeat it here for callers that skip validation.
    if (modified !== (request.modification !== undefined)) {
      throw new ContextError('INVALID_REQUEST', 'modification is required for approved_modified and allowed only there');
    }
    const change = modified ? request.modification : undefined;
    checkChange(condition, request.response, change);

    const respondedAt = clock.now();
    const approval = isApproval(request.response);
    const responseId = randomUUID();
    if (stuck) {
      const sameContent = request.response === stuck.response.response
        && JSON.stringify(change ?? null) === JSON.stringify(stuck.response.modification ?? null);
      if (!sameContent) {
        throw new ContextError('CONFLICT', 'the earlier approval is unresolved; approve again with the same content');
      }
      const event = stuck.event as typeof schema.outboxEvent.$inferSelect;
      await tx.update(schema.outboxEvent).set({ status: 'pending', attempts: 0, nextAttemptAt: respondedAt })
        .where(eq(schema.outboxEvent.id, event.id));
      const [row] = await tx.insert(schema.proposalResponse).values({
        id: responseId, subjectRef, proposalId, version: latest.version, response: request.response,
        modification: change ?? null, commandRef: request.commandId, requestDigest: digest,
        deviceRef: principal.deviceId ?? null, respondedAt, approvalRequestRef: event.id,
        approvalState: 'pending', approvalStateAt: respondedAt,
      }).returning();
      return toResult(row, latest.status);
    }
    // Approval asks track B to register the routine through the outbox, in this same transaction (M3).
    const adjustedSchedule = approval && latest.mode === 'adjust' ? scheduleFor(approvedCondition(condition, change ?? null), respondedAt) : null;
    if (approval && latest.mode === 'adjust' && (!adjustedSchedule || !latest.baseRoutineRef || !latest.baseRoutineVersion)) {
      throw new ContextError('CONFLICT', 'this adjustment no longer has a routine to change');
    }
    const approvalRequestRef = adjustedSchedule ? await enqueue(tx, {
      subjectRef, dataMode: latest.dataMode as DataMode, eventType: 'routine_adjustment_requested',
      eventKey: `adjust:${responseId}`, aggregateRef: responseId,
      payload: {
        schema: payloadSchemas.routine_adjustment_requested, commandRef: `adjust:${responseId}`, requestedAt: respondedAt.toISOString(),
        userId: subjectRef, dataMode: latest.dataMode as DataMode, routineRef: latest.baseRoutineRef as string,
        seenVersion: Number(latest.baseRoutineVersion), schedule: adjustedSchedule, changeNote: 'adjusted to the user\'s recent behaviour',
      },
    }, respondedAt) : approval ? await enqueue(tx, {
      subjectRef, dataMode: latest.dataMode as DataMode, eventType: 'routine_approval_requested',
      eventKey: `approval:${responseId}`, aggregateRef: responseId,
      payload: {
        schema: payloadSchemas.routine_approval_requested, commandRef: `approval:${responseId}`,
        requestedAt: respondedAt.toISOString(), userId: subjectRef, vehicleId: latest.vehicleRef,
        dataMode: latest.dataMode as DataMode,
        proposal: { proposalId, version: latest.version, routineKind: latest.routineKind, mode: latest.mode, responseId,
          response: request.response as 'approved' | 'approved_modified' },
        place: await placeCopy(tx, latest.placeId), condition: conditionForB(approvedCondition(condition, change ?? null), respondedAt),
        explanation: latest.explanation, includesSynthetic: latest.includesSynthetic,
      },
    }, respondedAt) : null;
    const [row] = await tx.insert(schema.proposalResponse).values({
      id: responseId, subjectRef, proposalId, version: latest.version, response: request.response,
      modification: change ?? null, commandRef: request.commandId, requestDigest: digest,
      deviceRef: principal.deviceId ?? null, respondedAt, approvalRequestRef,
      approvalState: approval ? 'pending' : null, approvalStateAt: approval ? respondedAt : null,
    }).returning();

    let status = latest.status;
    if (request.response === 'postponed') {
      const [earlier] = await tx.select({ response: schema.proposalResponse.response }).from(schema.proposalResponse)
        .where(and(eq(schema.proposalResponse.proposalId, proposalId), eq(schema.proposalResponse.subjectRef, subjectRef),
          ne(schema.proposalResponse.id, responseId)))
        .orderBy(desc(schema.proposalResponse.respondedAt)).limit(1);
      // M7 and design v0.1 D2, by the routine's rhythm since 2026-11-12 (tuning/derive-tuning.ts postponeDays).
      const hiddenDays = postponeDays(latest.estimatedCondition, earlier?.response === 'postponed');
      await tx.update(schema.routineProposal).set({ hiddenUntil: new Date(respondedAt.getTime() + hiddenDays * DAY) })
        .where(and(eq(schema.routineProposal.proposalId, proposalId), eq(schema.routineProposal.version, latest.version)));
    }
    if (request.response === 'rejected') {
      await tx.update(schema.routineProposal).set({ status: 'rejected' })
        .where(and(eq(schema.routineProposal.proposalId, proposalId), eq(schema.routineProposal.version, latest.version)));
      status = 'rejected';
    }
    return toResult(row, status);
  });
}
