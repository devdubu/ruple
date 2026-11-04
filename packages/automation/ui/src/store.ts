// 목업용 메모리 저장소. 제안 페이지에서 승인한 루틴이 루틴 관리 페이지에 보이도록 두 페이지가 공유한다. 새로고침하면 샘플로 돌아간다.
import { useSyncExternalStore } from 'react';
import {
  routineName, sampleProposals, sampleRoutines, type Routine, type RoutineProposal, type SamplePlace, type SampleSchedule,
} from './sample-data';

export interface Notice { id: number; text: string }
interface MockState { proposals: RoutineProposal[]; routines: Routine[]; notice?: Notice }
export interface RoutineInput { name: string; place: SamplePlace; schedule: SampleSchedule }

const initial = (): MockState => ({ proposals: sampleProposals, routines: sampleRoutines });
let state = initial();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
let noticeId = 0;
// notice는 문자열로 넘기면 토스트용 객체로 바꾼다. 같은 문구가 연달아 와도 새 토스트로 뜬다.
const update = ({ notice, ...next }: Partial<Omit<MockState, 'notice'>> & { notice?: string }) => {
  state = { ...state, ...next, ...(notice ? { notice: { id: ++noticeId, text: notice } } : {}) };
  emit();
};

// after 이후(미포함)에서 일정에 맞는 첫 실행 시각.
export function nextRun({ days, time }: SampleSchedule, after = new Date()): string {
  const [hours, minutes] = time.split(':').map(Number);
  const next = new Date(after);
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= after.getTime()) next.setDate(next.getDate() + 1);
  for (let i = 0; i < 7 && !days.includes(next.getDay()); i += 1) next.setDate(next.getDate() + 1);
  return next.toISOString();
}

let created = 0;
const patch = (id: string, change: (routine: Routine) => Routine) => state.routines.map((item) => (item.id === id ? change(item) : item));

export function useMockStore(): MockState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export const mockActions = {
  approve(proposal: RoutineProposal, time: string) {
    const schedule = { ...proposal.schedule, time };
    const routine: Routine = {
      id: `routine-${proposal.id}`, name: routineName(proposal.place), place: proposal.place, schedule,
      version: 1, status: 'active', nextRunAt: nextRun(schedule), source: 'proposal',
    };
    update({
      proposals: state.proposals.filter((item) => item.id !== proposal.id),
      routines: [routine, ...state.routines],
      notice: `${routine.name} 루틴을 ${time} 출발로 저장했어요.`,
    });
  },
  reject(id: string) {
    update({ proposals: state.proposals.filter((item) => item.id !== id), notice: '제안을 거절했어요.' });
  },
  create({ name, place, schedule }: RoutineInput) {
    created += 1;
    const routine: Routine = {
      id: `routine-manual-${created}`, name, place, schedule, version: 1, status: 'active', nextRunAt: nextRun(schedule), source: 'manual',
    };
    update({ routines: [routine, ...state.routines], notice: `${routine.name} 루틴을 추가했어요.` });
  },
  // 승인된 정의를 바꾸면 새 버전. 다음 실행은 새 일정으로 다시 계산한다.
  edit(id: string, { name, place, schedule }: RoutineInput) {
    update({
      routines: patch(id, (routine) => ({ ...routine, name, place, schedule, version: routine.version + 1, nextRunAt: nextRun(schedule) })),
      notice: '루틴을 수정했어요.',
    });
  },
  skipNext(id: string) {
    const target = state.routines.find((item) => item.id === id);
    if (!target) return;
    update({
      routines: patch(id, (routine) => ({ ...routine, nextRunAt: nextRun(routine.schedule, new Date(routine.nextRunAt)) })),
      notice: `${target.name} 다음 실행을 한 번 건너뛰어요.`,
    });
  },
  // 끄면 예정 실행이 멈추고, 다시 켜면 지금 기준으로 다음 실행을 잡는다. 정의(버전)는 그대로.
  toggle(id: string) {
    const target = state.routines.find((item) => item.id === id);
    if (!target) return;
    const on = target.status !== 'active';
    update({
      routines: patch(id, (routine) => ({ ...routine, status: on ? 'active' : 'inactive', nextRunAt: on ? nextRun(routine.schedule) : routine.nextRunAt })),
      notice: on ? `${target.name} 루틴을 켰어요.` : `${target.name} 루틴을 껐어요.`,
    });
  },
  remove(id: string) {
    update({ routines: state.routines.filter((item) => item.id !== id), notice: '루틴을 삭제했어요.' });
  },
  clearNotice(id: number) {
    if (state.notice?.id !== id) return;
    state = { ...state, notice: undefined };
    emit();
  },
  reset() { state = initial(); emit(); },
};
