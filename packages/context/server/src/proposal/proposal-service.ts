// What the HTTP layer needs from proposals. It binds the database and clock so the controller stays free of both.
import type { Clock, Db, Principal } from '../runtime-types';
import { getProposal, listProposals, type ProposalView } from './read-proposals';
import { respondToProposal, type ResponseRequest, type ResponseResult } from './respond-to-proposal';

export const proposalStatuses = ['proposed', 'approved', 'rejected', 'superseded', 'withdrawn'] as const;
export type ProposalStatus = (typeof proposalStatuses)[number];

export interface ProposalService {
  list(subjectRef: string, status: ProposalStatus): Promise<{ proposals: ProposalView[] }>;
  get(subjectRef: string, proposalId: string): Promise<ProposalView>;
  respond(principal: Principal, proposalId: string, request: ResponseRequest): Promise<ResponseResult>;
}

export function createProposalService(db: Db, clock: Clock): ProposalService {
  return {
    list: (subjectRef, status) => listProposals(db, subjectRef, status, clock.now()),
    get: (subjectRef, proposalId) => getProposal(db, subjectRef, proposalId),
    respond: (principal, proposalId, request) => respondToProposal(db, principal, proposalId, request, clock),
  };
}
