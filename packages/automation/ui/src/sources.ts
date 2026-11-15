// 화면이 쓰는 저장소 경계. 루틴은 자동화 API(/api/v1/routines), 제안은 트랙 A의 컨텍스트 API(/api/v1/context/proposals).
// 목업 구현은 mock.ts에 있고, 어느 쪽을 쓸지는 apps/web이 환경값으로 고른다.
import type { ApiClients } from '@ruple/platform-client';
import type { DeviceProfile } from '@ruple/presentation';
import { decodeDeleted, decodeProposalList, decodeProposalResult, decodeRoutine, decodeRoutineList } from './decode';
import {
  newCommandRef, randomId, screenTimeZone,
  type Proposal, type ProposalModification, type ProposalResponseKind, type ProposalResult, type Routine, type RoutineDraft,
} from './model';

export interface RoutineSource {
  list(): Promise<Routine[]>;
  /** 직접 등록. 항상 manual·userEdited */
  create(draft: RoutineDraft): Promise<Routine>;
  /** 승인된 정의를 바꾸면 새 버전. seenVersion이 현재와 다르면 409 */
  update(id: string, seenVersion: number, draft: RoutineDraft): Promise<Routine>;
  toggle(id: string, seenVersion: number, active: boolean): Promise<Routine>;
  remove(id: string, seenVersion: number): Promise<void>;
  skipNext(id: string): Promise<Routine>;
}

export interface ProposalSource {
  list(): Promise<Proposal[]>;
  /** 승인·고쳐서 승인·거절·나중에. 승인의 루틴 등록은 트랙 A가 서버 간 호출로 하므로 결과의 approval을 봐야 한다. */
  respond(proposal: Proposal, response: ProposalResponseKind, modification?: ProposalModification): Promise<ProposalResult>;
}

export interface AutomationSources { mode: 'mock' | 'api'; routines: RoutineSource; proposals: ProposalSource }

type Client = ApiClients['automation'];
const routinePath = (id?: string, action?: string) => ['/api/v1/routines', id && encodeURIComponent(id), action].filter(Boolean).join('/');

export function createApiRoutineSource(client: Client, device: DeviceProfile): RoutineSource {
  const tz = screenTimeZone();
  const fields = (draft: RoutineDraft) => ({ name: draft.name, target: draft.place, schedule: { type: 'weekly', days: draft.days, time: draft.time, tz } });
  const post = (path: string, body: Record<string, unknown>) => client.request(path, decodeRoutine, { method: 'POST', body: { commandRef: newCommandRef(device), ...body } });
  return {
    list: () => client.get(routinePath(), decodeRoutineList),
    create: (draft) => post(routinePath(), { kind: 'movement', ...fields(draft), action: { type: 'navigate' }, source: 'manual', approvedFrom: device, userEdited: true }),
    update: (id, seenVersion, draft) => client.request(routinePath(id), decodeRoutine, { method: 'PATCH', body: { commandRef: newCommandRef(device), seenVersion, ...fields(draft) } }),
    toggle: (id, seenVersion, active) => post(routinePath(id, 'toggle'), { seenVersion, active }),
    remove: async (id, seenVersion) => { await client.request(routinePath(id, 'delete'), decodeDeleted, { method: 'POST', body: { commandRef: newCommandRef(device), seenVersion } }); },
    skipNext: (id) => post(routinePath(id, 'skip-next'), {}),
  };
}

export function createApiProposalSource(client: ApiClients['context']): ProposalSource {
  return {
    list: () => client.get('/api/v1/context/proposals', decodeProposalList),
    respond: (proposal, response, modification) => client.request(`/api/v1/context/proposals/${encodeURIComponent(proposal.proposalId)}/responses`, decodeProposalResult, {
      method: 'POST', body: { commandId: randomId(), version: proposal.version, response, ...(modification ? { modification } : {}) },
    }),
  };
}
