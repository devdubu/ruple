// What the HTTP layer needs from proposals. It binds the database and clock so the controller stays free of both.
import { and, eq, gte } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Clock, Db, Principal } from '../runtime-types';
import { capProposals, seoulDayStart } from './frequency-cap';
import { forMoment, type MomentCard, type Surface } from './moment';
import { readMoment } from './moment-store';
import { getProposal, listProposals, type ProposalView } from './read-proposals';
import { respondToProposal, type ResponseRequest, type ResponseResult } from './respond-to-proposal';
import { recordRoutineReaction, type RoutineReactionRequest, type RoutineReactionResult } from '../tuning/record-routine-reaction';
import { recomputeTuning } from '../tuning/tuning-store';

export const proposalStatuses = ['proposed', 'approved', 'rejected', 'superseded', 'withdrawn'] as const;
export type ProposalStatus = (typeof proposalStatuses)[number];

export interface ProposalService {
  /**
   * With `surface`, waiting proposals are also fitted to the moment (moment.ts): nothing in a moving car, the place just
   * visited first when parked, a commute card held back around its own departure on the phone.
   */
  list(subjectRef: string, status: ProposalStatus, where?: { surface: Surface; vehicleRef?: string }): Promise<{ proposals: ProposalView[] }>;
  get(subjectRef: string, proposalId: string): Promise<ProposalView>;
  respond(principal: Principal, proposalId: string, request: ResponseRequest): Promise<ResponseResult>;
  recordReaction(principal: Principal, request: RoutineReactionRequest): Promise<RoutineReactionResult>;
}

function momentCardOf(view: ProposalView): MomentCard {
  return view.routineKind === 'commute'
    ? { routineKind: view.routineKind, placeId: view.place.placeId, departure: view.condition.departureLocalTime, weekdays: view.condition.weekdays }
    : { routineKind: view.routineKind, placeId: view.place.placeId };
}

export function createProposalService(db: Db, clock: Clock): ProposalService {
  return {
    list: async (subjectRef, status, where) => {
      const now = clock.now();
      const result = await listProposals(db, subjectRef, status, now);
      if (status !== 'proposed') return result;
      if (where) {
        const moment = await readMoment(db, subjectRef, where.surface, now, where.vehicleRef);
        const cards = result.proposals.map((view) => ({ view, ...momentCardOf(view) }));
        result.proposals = forMoment(cards, moment).map((card) => card.view);
      }
      const answered = await db.select({ id: schema.proposalResponse.id }).from(schema.proposalResponse)
        .where(and(eq(schema.proposalResponse.subjectRef, subjectRef), gte(schema.proposalResponse.respondedAt, seoulDayStart(now))));
      return { proposals: capProposals(result.proposals, answered.length) };
    },
    get: (subjectRef, proposalId) => getProposal(db, subjectRef, proposalId),
    respond: async (principal, proposalId, request) => {
      const result = await respondToProposal(db, principal, proposalId, request, clock);
      await recomputeTuning(db, principal.userId, clock.now());
      return result;
    },
    recordReaction: async (principal, request) => {
      const result = await recordRoutineReaction(db, principal, request, clock);
      if (result.matched) await recomputeTuning(db, principal.userId, clock.now());
      return result;
    },
  };
}
