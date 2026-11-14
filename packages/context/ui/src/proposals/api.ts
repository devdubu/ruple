import { serviceQueryKey, useApiClient, useMutation, useQuery, useQueryClient } from '@ruple/platform-client';
import { useDeviceProfile } from '@ruple/presentation';
import { useCallback } from 'react';

// Follows the draft contracts context-routine-proposal 0.4.0 and context-proposal-response 0.2.2.
// 🚧 Move these types to @ruple/context-contracts when the contracts are registered.

export interface Adjustment {
  reason: 'drift' | 'repeated_skips' | 'repeated_snoozes';
  from: { departure?: string | null; intervalDays?: number | null };
  observed: number;
}

interface ProposalCommon {
  proposalId: string;
  version: number;
  place: { placeId: string; name: string | null; category?: string | null };
  explanation: { text: string };
  includesSynthetic: boolean;
}
export interface CommuteProposal extends ProposalCommon {
  routineKind: 'commute';
  mode: 'timed' | 'confirm' | 'adjust';
  adjustment?: Adjustment;
  /** `leaving`: a confirm card that can start the routine when the user leaves home, approved as it is. */
  condition: { weekdays: number[]; departureLocalTime: string | null; leaving?: { placeId: string; between: [string, string] } };
  basis: { confidence: 'frequent' | 'sometimes' | null; observedDays: number; matchedDays: number };
}
export interface AccumulationProposal extends ProposalCommon {
  routineKind: 'accumulation';
  mode: 'ask' | 'propose' | 'adjust';
  adjustment?: Adjustment;
  condition: { intervalDays: number | null; nextDueAt: string | null; choicesDays: number[] | null };
  basis: { visitCount: number };
}
export interface MaintenanceProposal extends ProposalCommon {
  routineKind: 'maintenance';
  mode: 'propose';
  condition: { item: 'engine_oil'; nextDueAt: string; baselineOdometerKm: number | null };
}
export type Proposal = CommuteProposal | AccumulationProposal | MaintenanceProposal;

export interface Modification { departureLocalTime?: string; weekdays?: number[]; intervalDays?: number }
export type ResponseKind = 'approved' | 'approved_modified' | 'rejected' | 'postponed';
export interface ResponseBody { commandId: string; version: number; response: ResponseKind; modification?: Modification }
export interface ResponseResult { response: ResponseKind; approval: { state: string } | null }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const kinds = ['commute', 'accumulation', 'maintenance'];

function decodeProposal(value: unknown): Proposal {
  if (!isRecord(value) || typeof value.proposalId !== 'string' || typeof value.version !== 'number'
    || !kinds.includes(value.routineKind as string) || !isRecord(value.place) || !isRecord(value.explanation)
    || !isRecord(value.condition)) throw new Error('Unexpected proposal');
  return value as unknown as Proposal;
}
export function decodeProposalList(value: unknown): Proposal[] {
  if (!isRecord(value) || !Array.isArray(value.proposals)) throw new Error('Unexpected proposal list');
  return value.proposals.map(decodeProposal);
}
function decodeResult(value: unknown): ResponseResult {
  if (!isRecord(value) || typeof value.response !== 'string') throw new Error('Unexpected response result');
  return value as unknown as ResponseResult;
}

const proposalsKey = serviceQueryKey('context', 'proposals');

/** The server fits the list to the moment for this surface; in the car it is read again as the car stops or moves. */
export function useProposals() {
  const api = useApiClient('context');
  const surface = useDeviceProfile() === 'car' ? 'car' : 'phone';
  return useQuery({
    queryKey: [...proposalsKey, surface],
    queryFn: ({ signal }) => api.get(`/api/v1/context/proposals?surface=${surface}`, decodeProposalList, { signal }),
    refetchInterval: surface === 'car' ? 30_000 : false,
  });
}

export function useRespondToProposal() {
  const api = useApiClient('context');
  const queries = useQueryClient();
  return useMutation({
    mutationFn: ({ proposalId, body }: { proposalId: string; body: ResponseBody }) =>
      api.request(`/api/v1/context/proposals/${proposalId}/responses`, decodeResult, { method: 'POST', body }),
    // A conflict means the card is out of date, so every outcome refreshes the list.
    onSettled: () => queries.invalidateQueries({ queryKey: proposalsKey }),
  });
}

/** The server hands an approval to track B within seconds; past this the answer may still come, but the screen stops asking. */
const approvalWatch = { everyMs: 2_000, tries: 10 };

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
});

/**
 * Follows an approval until the routine is registered or refused, and returns that state ('pending' if it never settled).
 * It asks by sending the same answer again: with the same command key the server records nothing and replays the
 * result with the current approval state. Once registered, the routine and run lists (track B's screens) are told
 * to read again, so the routine tab does not keep showing "no routines" from before the approval.
 */
export function useApprovalOutcome() {
  const api = useApiClient('context');
  const queries = useQueryClient();
  return useCallback(async (proposalId: string, body: ResponseBody, signal: AbortSignal): Promise<string> => {
    for (let attempt = 0; attempt < approvalWatch.tries; attempt += 1) {
      await pause(approvalWatch.everyMs, signal);
      const result = await api.request(`/api/v1/context/proposals/${proposalId}/responses`, decodeResult, { method: 'POST', body, signal });
      const state = result.approval?.state ?? 'pending';
      if (state === 'pending') continue;
      if (state === 'succeeded') await queries.invalidateQueries({ queryKey: serviceQueryKey('automation') });
      return state;
    }
    return 'pending';
  }, [api, queries]);
}

/** getRandomValues also works on local HTTP pages where randomUUID is missing. */
export function newCommandId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
