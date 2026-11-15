// DB·서버·차량 없이 도는 목업 저장소. 서버의 상태 전이 규칙을 흉내 내고, 판정 루프와 차량 앱의 응답은 바로 온 것으로 친다. 새로고침하면 샘플로 돌아간다.
import { ApiError } from '@ruple/platform-client';
import {
  activeStatuses, isOpenAlert, isTerminal, type AllowedCommands, type Execution, type ExecutionStatus, type TimelineEntry,
} from './model';
import { sampleExecutions } from './sample-data';
import type { ExecutionSource } from './sources';

export interface MockExecutionSource extends ExecutionSource {
  reset(): void;
  snapshot(): Execution[];
}

const PAGE = 20;
const RETRY_WINDOW_MS = 3 * 3600 * 1000;
// 🚧 M4 알림 정책 기본값(서버 DEFAULT_POLICY)과 같은 값. 루틴별 정책이 생기면 서버가 돌려주는 값을 쓴다.
const SNOOZE_MS = 7 * 24 * 3600 * 1000;
const MAX_SNOOZES = 3;

const clone = <T>(value: T): T => structuredClone(value);
const conflict = () => new ApiError('http', { status: 409, code: 'CONFLICT' });
const notFound = () => new ApiError('http', { status: 404, code: 'NOT_FOUND' });
const byDue = (direction: 1 | -1) => (a: Execution, b: Execution) => direction * (Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.id.localeCompare(b.id));

export function allowedCommands(execution: Execution, now: Date): AllowedCommands {
  const s = execution.status;
  return {
    // 서버와 같은 규칙: 연기는 알림 건만. 길안내 건은 연기 간격(7일)이 매일 도는 길안내를 멈추게 하므로 받지 않는다.
    snooze: execution.action.type === 'notify' && (s === 'planned' || s === 'due' || s === 'requested' || s === 'accepted') && execution.snoozeCount < MAX_SNOOZES,
    cancel: s !== 'succeeded' && s !== 'cancelled' && s !== 'expired' && !(activeStatuses.includes(s) && execution.cancelRequestedAt !== null),
    retry: (s === 'failed' || s === 'unconfirmed' || s === 'expired') && Date.parse(execution.dueAt) + RETRY_WINDOW_MS > now.getTime(),
    confirmNow: s === 'planned' || s === 'snoozed',
  };
}

export function createMockExecutionSource(): MockExecutionSource {
  let items = clone(sampleExecutions);
  const now = () => new Date();
  const find = (id: string) => {
    const execution = items.find((item) => item.id === id);
    if (!execution) throw notFound();
    return execution;
  };
  const view = (execution: Execution, withTimeline = true): Execution => ({
    ...clone(execution), allowed: allowedCommands(execution, now()), timeline: withTimeline ? clone(execution.timeline) : null,
  });
  const move = (execution: Execution, status: ExecutionStatus, source: TimelineEntry['source'], patch: Partial<Execution> = {}) => {
    const at = now().toISOString();
    const next: Execution = { ...execution, ...patch, status, statusChangedAt: at, timeline: [...(execution.timeline ?? []), { status, at, source }] };
    items = items.map((item) => (item.id === execution.id ? next : item));
    return next;
  };
  const todayRange = () => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    return { start: start.getTime(), end: end.getTime() };
  };
  // 판정 루프가 차량에 요청하고 차량 앱이 접수한 것으로 친다: due → requested → accepted
  const dispatch = (execution: Execution, patch: Partial<Execution>) => {
    move(execution, 'due', 'user', patch);
    move(find(execution.id), 'requested', 'system');
    return view(move(find(execution.id), 'accepted', 'vehicle_report'));
  };

  return {
    mode: 'mock',
    async listToday() {
      const { start, end } = todayRange();
      return items
        .filter((item) => (Date.parse(item.dueAt) >= start && Date.parse(item.dueAt) < end) || activeStatuses.includes(item.status))
        .sort(byDue(1)).map((item) => view(item));
    },
    async listPast(cursor) {
      const { start } = todayRange();
      const offset = cursor ? Number(cursor) : 0;
      if (!Number.isInteger(offset) || offset < 0) throw new ApiError('http', { status: 400, code: 'INVALID_REQUEST' });
      const past = items.filter((item) => isTerminal(item) && Date.parse(item.dueAt) < start).sort(byDue(-1));
      return { items: past.slice(offset, offset + PAGE).map((item) => view(item, false)), nextCursor: offset + PAGE < past.length ? String(offset + PAGE) : null };
    },
    async command(id, command) {
      const execution = find(id);
      const allowed = allowedCommands(execution, now());
      switch (command) {
        case 'snooze':
          if (!allowed.snooze) throw conflict();
          return view(move(execution, 'snoozed', 'user', { snoozedUntil: new Date(now().getTime() + SNOOZE_MS).toISOString(), snoozeCount: execution.snoozeCount + 1 }));
        case 'confirm-now':
          if (!allowed.confirmNow) throw conflict();
          return dispatch(execution, { snoozedUntil: null });
        case 'cancel': {
          if (!allowed.cancel) throw conflict();
          // 알림 건은 차량 동작이 없어 전달된 뒤에도 바로 취소된다.
          if (!activeStatuses.includes(execution.status) || execution.action.type === 'notify') return view(move(execution, 'cancelled', 'user', { cancelReason: 'user_cancel', snoozedUntil: null }));
          // 차량에 이미 요청한 건: 취소 요청만 받고(202) 차량 보고로 취소된다. 응답은 취소 요청 중, 목업은 다음 읽기 때 취소돼 있다.
          const before = view({ ...execution, cancelRequestedAt: now().toISOString() });
          move(execution, 'cancelled', 'vehicle_report', { cancelReason: 'user_cancel', cancelRequestedAt: before.cancelRequestedAt });
          return before;
        }
        case 'retry':
          if (!allowed.retry) throw conflict();
          return dispatch(execution, { attempt: execution.attempt + 1, lastError: null });
      }
    },
    async listAlerts() {
      return (await this.listToday()).filter(isOpenAlert);
    },
    vehicle: {
      async start(id) {
        const execution = find(id);
        if (execution.status !== 'requested' && execution.status !== 'accepted') throw conflict();
        return view(move(execution, 'in_progress', 'vehicle_report'));
      },
      async finish(id) {
        const execution = find(id);
        if (!activeStatuses.includes(execution.status)) throw conflict();
        return view(move(execution, 'succeeded', 'vehicle_report'));
      },
      // 목업의 취소는 명령 때 바로 확정되므로 확인할 것이 없다.
      async confirmCancels() { return []; },
    },
    async resolve(id) {
      const execution = find(id);
      if (execution.action.type !== 'notify' || isTerminal(execution)) throw conflict();
      return view(move(execution, 'succeeded', 'user'));
    },
    reset() { items = clone(sampleExecutions); },
    snapshot() { return clone(items); },
  };
}
