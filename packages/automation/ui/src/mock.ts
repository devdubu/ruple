// DB·서버 없이 도는 목업 저장소. 제안을 승인하면 루틴 목록에 바로 생긴다(실제로는 트랙 A가 서버 간 호출로 등록). 새로고침하면 샘플로 돌아간다.
import { ApiError } from '@ruple/platform-client';
import { isCommuteProposal, nextRun, proposalPlaceName, randomId, routineName, type Place, type Proposal, type ProposalResult, type Routine, type RoutineDraft } from './model';
import { proposalPlaces, sampleProposals, sampleRoutines } from './sample-data';
import type { AutomationSources } from './sources';

export interface MockSources extends AutomationSources {
  reset(): void;
  snapshot(): { routines: Routine[]; proposals: Proposal[] };
  /** 시험용. 다음 reset까지 이 제안 목록을 쓴다. */
  seedProposals(items: Proposal[]): void;
}

const clone = <T>(value: T): T => structuredClone(value);
const conflict = () => new ApiError('http', { status: 409, code: 'CONFLICT' });
const notFound = () => new ApiError('http', { status: 404, code: 'NOT_FOUND' });

export function createMockSources(): MockSources {
  let routines = clone(sampleRoutines);
  let proposals: Proposal[] = clone(sampleProposals);
  let created = 0;
  const now = () => new Date().toISOString();
  const find = (id: string) => {
    const routine = routines.find((item) => item.id === id);
    if (!routine) throw notFound();
    return routine;
  };
  const replace = (next: Routine) => { routines = routines.map((item) => (item.id === next.id ? next : item)); return clone(next); };
  const weekly = (draft: RoutineDraft, tz: string): Routine['schedule'] => ({ type: 'weekly', days: [...draft.days].sort((a, b) => a - b), time: draft.time, tz });
  const checkVersion = (routine: Routine, seenVersion: number) => { if (routine.version !== seenVersion) throw conflict(); };

  return {
    mode: 'mock',
    routines: {
      async list() { return clone(routines); },
      async create(draft) {
        created += 1;
        const at = now();
        const routine: Routine = {
          id: `routine-manual-${created}`, name: draft.name, kind: 'movement', status: 'active', source: 'manual', version: 1,
          target: draft.place, schedule: weekly(draft, 'Asia/Seoul'), action: { type: 'navigate' }, nextRunAt: nextRun(draft.days, draft.time),
          createdAt: at, updatedAt: at,
        };
        routines = [routine, ...routines];
        return clone(routine);
      },
      async update(id, seenVersion, draft) {
        const routine = find(id);
        checkVersion(routine, seenVersion);
        const tz = routine.schedule.type === 'weekly' ? routine.schedule.tz : 'Asia/Seoul';
        return replace({
          ...routine, name: draft.name, target: draft.place, schedule: weekly(draft, tz), version: routine.version + 1,
          nextRunAt: routine.status === 'active' ? nextRun(draft.days, draft.time) : null, updatedAt: now(),
        });
      },
      // 끄면 예정 실행이 멈추고, 다시 켜면 지금 기준으로 다음 실행을 잡는다. 정의(버전)는 그대로.
      async toggle(id, seenVersion, active) {
        const routine = find(id);
        checkVersion(routine, seenVersion);
        const schedule = routine.schedule;
        const nextRunAt = active && schedule.type === 'weekly' ? nextRun(schedule.days, schedule.time) : null;
        return replace({ ...routine, status: active ? 'active' : 'inactive', nextRunAt, updatedAt: now() });
      },
      async remove(id, seenVersion) {
        checkVersion(find(id), seenVersion);
        routines = routines.filter((item) => item.id !== id);
      },
      async skipNext(id) {
        const routine = find(id);
        if (routine.schedule.type !== 'weekly' || !routine.nextRunAt) return clone(routine);
        return replace({ ...routine, nextRunAt: nextRun(routine.schedule.days, routine.schedule.time, new Date(routine.nextRunAt)) });
      },
    },
    proposals: {
      async list() { return clone(proposals); },
      async respond(proposal, response, modification) {
        const current = proposals.find((item) => item.proposalId === proposal.proposalId);
        if (!current) throw notFound();
        if (current.version !== proposal.version) throw conflict();
        const at = now();
        const base = { responseId: randomId(), proposalId: current.proposalId, version: current.version, response, modification: modification ?? null, respondedAt: at };
        // 나중에: 후보 상태를 바꾸지 않는다. 목록에 그대로 남는다.
        if (response === 'postponed') return { ...base, proposalStatus: 'proposed', approval: null } satisfies ProposalResult;
        proposals = proposals.filter((item) => item.proposalId !== current.proposalId);
        if (response === 'rejected') return { ...base, proposalStatus: 'rejected', approval: null } satisfies ProposalResult;
        // 장주기·정비 승인은 트랙 A 화면 몫. 이 대역은 출근 제안만 루틴으로 만든다.
        if (!isCommuteProposal(current)) throw new ApiError('http', { status: 400, code: 'INVALID_REQUEST' });
        const time = modification?.departureLocalTime ?? current.condition.departureLocalTime;
        if (!time) throw new ApiError('http', { status: 400, code: 'INVALID_REQUEST' });
        const days = modification?.weekdays ?? current.condition.weekdays;
        const place: Place = proposalPlaces[current.place.placeId]
          ?? { poiId: `PLACE-${current.place.placeId}`, name: proposalPlaceName(current.place), address: '', category: 'OTHER' };
        const routine: Routine = {
          id: `routine-${current.proposalId}`, name: routineName(place), kind: 'movement', status: 'active', source: 'proposal', version: 1,
          target: place, schedule: { type: 'weekly', days: [...days].sort((a, b) => a - b), time, tz: current.condition.timeZone },
          action: { type: 'navigate' }, nextRunAt: nextRun(days, time), createdAt: at, updatedAt: at,
        };
        routines = [routine, ...routines];
        return { ...base, proposalStatus: 'approved', approval: { state: 'succeeded', updatedAt: at } } satisfies ProposalResult;
      },
    },
    reset() { routines = clone(sampleRoutines); proposals = clone(sampleProposals); created = 0; },
    snapshot() { return { routines: clone(routines), proposals: clone(proposals) }; },
    seedProposals(items) { proposals = clone(items); },
  };
}
