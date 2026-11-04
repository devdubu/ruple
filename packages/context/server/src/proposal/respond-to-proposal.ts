// Follows contracts/drafts/context-proposal-response (unreviewed draft).
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { type Clock, ContextError, type Db, type Principal, requestDigest } from '../runtime-types';

type ResponseKind = 'approved' | 'approved_modified' | 'rejected' | 'postponed';
type ApprovalState = 'pending' | 'succeeded' | 'failed' | 'conflict' | 'unknown';

export interface Modification { departureLocalTime?: string; weekdays?: number[] }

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
 * Approval only records `pending`: registering the routine belongs to track B (M3, 🚧 contract not drafted).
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
    const [inFlight] = await tx.select({ id: schema.proposalResponse.id }).from(schema.proposalResponse)
      .where(and(eq(schema.proposalResponse.proposalId, proposalId), eq(schema.proposalResponse.version, latest.version),
        inArray(schema.proposalResponse.approvalState, ['pending', 'unknown'])));
    if (inFlight) throw new ContextError('CONFLICT', 'an approval for this proposal is still being processed');

    const condition = latest.estimatedCondition as { weekdays: number[]; departure: string | null };
    const modified = request.response === 'approved_modified';
    // The schema already ties `modification` to approved_modified; repeat it here for callers that skip validation.
    if (modified !== (request.modification !== undefined)) {
      throw new ContextError('INVALID_REQUEST', 'modification is required for approved_modified and allowed only there');
    }
    const change = modified ? request.modification : undefined;
    // A confirm proposal has no time yet, so any approval must bring one.
    if (isApproval(request.response) && condition.departure === null && !change?.departureLocalTime) {
      throw new ContextError('INVALID_REQUEST', 'confirm proposals need a departure time (approved_modified)');
    }
    if (change) {
      const timeSame = change.departureLocalTime === undefined || change.departureLocalTime === condition.departure;
      const daysSame = change.weekdays === undefined || sameWeekdays(change.weekdays, condition.weekdays);
      if (timeSame && daysSame) throw new ContextError('INVALID_REQUEST', 'modification does not change the proposal');
    }

    const respondedAt = clock.now();
    const approval = isApproval(request.response);
    const [row] = await tx.insert(schema.proposalResponse).values({
      id: randomUUID(), subjectRef, proposalId, version: latest.version, response: request.response,
      modification: change ?? null, commandRef: request.commandId, requestDigest: digest,
      deviceRef: principal.deviceId ?? null, respondedAt,
      approvalState: approval ? 'pending' : null, approvalStateAt: approval ? respondedAt : null,
    }).returning();

    let status = latest.status;
    if (request.response === 'rejected') {
      await tx.update(schema.routineProposal).set({ status: 'rejected' })
        .where(and(eq(schema.routineProposal.proposalId, proposalId), eq(schema.routineProposal.version, latest.version)));
      status = 'rejected';
    }
    return toResult(row, status);
  });
}
