import type { CANCEL_REASONS, EVENT_SOURCES, EXECUTION_STATUSES } from '../db/schema';
import type { NotificationPolicy } from './policy';
import { HOUR_MS } from './time';

// 실행 건 상태 전이. 저장 규칙 문서의 "실행 건 상태 바꾸기"를 코드로 옮긴 것입니다.
// 이 모듈은 DB를 모릅니다. 현재 상태와 명령을 받아 다음 상태와 이력 한 줄을 돌려주거나, 왜 안 되는지를 돌려줍니다.
// 상태를 실제로 저장하고 outbox에 사건을 넣는 일은 호출하는 쪽(서비스 계층)이 같은 트랜잭션에서 합니다.

export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];
export type CancelReason = (typeof CANCEL_REASONS)[number];
export type EventSource = (typeof EVENT_SOURCES)[number];
export type ActionType = 'navigate' | 'notify';

/** 예정 시각 뒤 이만큼 지나면 접수 없는 실행 건을 만료합니다. 🚧 트랙 B가 정한 값 */
export const EXPIRY_MS = 3 * HOUR_MS;
/** 길안내 시작 뒤 이만큼 보고가 없으면 확인 안 됨으로 둡니다. 🚧 트랙 B가 정한 값 */
export const UNCONFIRMED_MS = 3 * HOUR_MS;
/** 예정 시각 뒤 이만큼 지나면 다시 시도하지 않습니다. 🚧 트랙 B가 정한 값 */
export const RETRY_WINDOW_MS = 3 * HOUR_MS;

export const ACTIVE_STATUSES: readonly ExecutionStatus[] = ['requested', 'accepted', 'in_progress'];
export const RETRYABLE_STATUSES: readonly ExecutionStatus[] = ['failed', 'unconfirmed', 'expired'];
/** 더 바뀌지 않는 상태. "지난 실행" 목록은 이 상태만 봅니다. */
export const TERMINAL_STATUSES: readonly ExecutionStatus[] = ['succeeded', 'failed', 'cancelled', 'unconfirmed', 'expired'];

export interface ExecutionState {
  id: string;
  routineId: string;
  routineVersion: number;
  dueAt: Date;
  status: ExecutionStatus;
  cancelReason: CancelReason | null;
  attempt: number;
  snoozedUntil: Date | null;
  snoozeCount: number;
  expiresAt: Date | null;
  vehicleActionRef: string | null;
  presentationRef: string | null;
  lastError: string | null;
  /** 차량에 요청한 뒤 사용자가 취소를 눌러 차량에 취소 요청을 보낸 시각. 차량 보고(cancelled)가 와야 취소됩니다. 다시 시도하면 지웁니다 */
  cancelRequestedAt: Date | null;
  /** 지금 상태가 된 시각. 미확인 판정에 씁니다. */
  statusChangedAt: Date;
}

export interface ExecutionEvent {
  executionId: string;
  fromStatus: ExecutionStatus | null;
  toStatus: ExecutionStatus;
  source: EventSource;
  commandRef: string | null;
  reportRef: string | null;
  /** 전이 시각. 보고에 시각이 있으면 그 시각, 없으면 받은 시각 */
  at: Date;
  receivedAt: Date;
  payload: Record<string, unknown> | null;
}

export type VehicleReportStatus = 'accepted' | 'in_progress' | 'succeeded' | 'failed' | 'cancelled';

export type ExecutionCommand =
  | { type: 'mark_due' }
  | { type: 'request_issued'; vehicleActionRef?: string; presentationRef?: string }
  | { type: 'vehicle_report'; status: VehicleReportStatus; reportRef: string; reportedAt?: Date; errorDetail?: string }
  | { type: 'delivery_receipt'; status: 'delivered' | 'undelivered'; reportRef: string; detail?: string }
  | { type: 'snooze'; commandRef: string }
  | { type: 'confirm_now'; commandRef: string }
  | { type: 'cancel'; reason: CancelReason; commandRef?: string }
  | { type: 'retry'; commandRef: string }
  | { type: 'wake' }
  | { type: 'expire' }
  | { type: 'mark_unconfirmed' };

export interface TransitionContext {
  now: Date;
  actionType: ActionType;
  policy: NotificationPolicy;
}

export type TransitionFailure = 'conflict' | 'snooze_limit' | 'retry_window_passed' | 'not_yet';

export type TransitionResult =
  | { ok: true; execution: ExecutionState; event: ExecutionEvent }
  | { ok: false; code: TransitionFailure; current: ExecutionState };

/** 새 실행 건. 판정 루프가 다음 예정 시각을 계산한 뒤 만듭니다. */
export function createPlanned(input: {
  id: string; routineId: string; routineVersion: number; dueAt: Date; expiresAt: Date | null; now: Date;
}): { execution: ExecutionState; event: ExecutionEvent } {
  const execution: ExecutionState = {
    id: input.id, routineId: input.routineId, routineVersion: input.routineVersion, dueAt: input.dueAt,
    status: 'planned', cancelReason: null, attempt: 0, snoozedUntil: null, snoozeCount: 0, expiresAt: input.expiresAt,
    vehicleActionRef: null, presentationRef: null, lastError: null, cancelRequestedAt: null, statusChangedAt: input.now,
  };
  return { execution, event: event(execution, null, 'planned', 'system', input.now, input.now) };
}

/** 접수 없이 기다릴 수 있는 마지막 시각. 예정 + 3시간과 다음 예정 시각 중 이른 쪽입니다. */
export function computeExpiresAt(dueAt: Date, nextDueAt: Date | null): Date {
  const byWindow = new Date(dueAt.getTime() + EXPIRY_MS);
  return nextDueAt && nextDueAt.getTime() < byWindow.getTime() ? nextDueAt : byWindow;
}

/** 예정 시각이 사전 알림 간격 안에 들어왔는지. 판정 루프가 planned 건을 볼지 정하는 기준입니다. */
export function isWithinLeadTime(execution: ExecutionState, now: Date, policy: NotificationPolicy): boolean {
  return execution.status === 'planned' && execution.dueAt.getTime() - policy.leadTimeS * 1000 <= now.getTime();
}

/** 같은 차량에 길안내가 이미 진행 중이면 새 길안내를 보내지 않습니다. 한 차량에 한 번에 하나입니다. */
export function canDispatchGuidance(sameVehicleStatuses: readonly ExecutionStatus[]): boolean {
  return !sameVehicleStatuses.some((status) => ACTIVE_STATUSES.includes(status));
}

/** 시계만 보고 시스템이 해야 할 전이. 없으면 null. 판정 루프가 매 분 실행 건마다 부릅니다. */
export function pendingTimeout(execution: ExecutionState, now: Date, actionType: ActionType = 'navigate'): ExecutionCommand | null {
  const t = now.getTime();
  switch (execution.status) {
    case 'snoozed':
      return execution.snoozedUntil && execution.snoozedUntil.getTime() <= t ? { type: 'wake' } : null;
    case 'accepted':
      // 알림 건의 accepted는 "화면에 전달됨"이고, 사용자가 손대지 않으면 만료 시각에 지남으로 끝납니다. 길안내 건의 accepted는 차량 보고를 기다립니다.
      if (actionType !== 'notify') return null;
      return execution.expiresAt && execution.expiresAt.getTime() <= t ? { type: 'expire' } : null;
    case 'planned':
    case 'due':
    case 'requested':
      return execution.expiresAt && execution.expiresAt.getTime() <= t ? { type: 'expire' } : null;
    case 'in_progress':
      return execution.statusChangedAt.getTime() + UNCONFIRMED_MS <= t ? { type: 'mark_unconfirmed' } : null;
    default:
      return null;
  }
}

export function transition(current: ExecutionState, command: ExecutionCommand, ctx: TransitionContext): TransitionResult {
  const fail = (code: TransitionFailure): TransitionResult => ({ ok: false, code, current });
  const move = (
    toStatus: ExecutionStatus, source: EventSource,
    patch: Partial<ExecutionState> = {}, meta: { commandRef?: string; reportRef?: string; at?: Date; payload?: Record<string, unknown> } = {},
  ): TransitionResult => {
    const at = meta.at ?? ctx.now;
    const execution: ExecutionState = { ...current, ...patch, status: toStatus, statusChangedAt: at };
    return { ok: true, execution, event: event(execution, current.status, toStatus, source, at, ctx.now, meta) };
  };
  const s = current.status;

  switch (command.type) {
    case 'mark_due':
      return s === 'planned' ? move('due', 'system') : fail('conflict');

    case 'request_issued':
      if (s !== 'due') return fail('conflict');
      return move('requested', 'system', {
        vehicleActionRef: command.vehicleActionRef ?? current.vehicleActionRef,
        presentationRef: command.presentationRef ?? current.presentationRef,
      });

    case 'vehicle_report': {
      // 길안내 동작만 차량 보고로 움직입니다. 보고 순서가 어긋나면(시작 전에 종료 등) 충돌로 두고 저장하지 않습니다.
      if (ctx.actionType !== 'navigate') return fail('conflict');
      const meta = { reportRef: command.reportRef, at: command.reportedAt, payload: command.errorDetail ? { errorDetail: command.errorDetail } : undefined };
      switch (command.status) {
        case 'accepted':
          return s === 'requested' ? move('accepted', 'vehicle_report', {}, meta) : fail('conflict');
        case 'in_progress':
          return s === 'requested' || s === 'accepted' ? move('in_progress', 'vehicle_report', {}, meta) : fail('conflict');
        case 'succeeded':
          return s === 'in_progress' ? move('succeeded', 'vehicle_report', {}, meta) : fail('conflict');
        case 'failed':
          return ACTIVE_STATUSES.includes(s)
            ? move('failed', 'vehicle_report', { lastError: command.errorDetail ?? 'vehicle reported failure' }, meta)
            : fail('conflict');
        case 'cancelled':
          return ACTIVE_STATUSES.includes(s) ? move('cancelled', 'vehicle_report', { cancelReason: 'user_cancel' }, meta) : fail('conflict');
      }
      return fail('conflict');
    }

    case 'delivery_receipt': {
      // 알림형 동작은 화면에 전달되면 accepted(전달됨)로 열어 둡니다. 사용자가 "다음에"로 연기하거나, 손대지 않으면 만료 시각에 지남으로 끝납니다.
      // 방문·정비 완료는 트랙 A의 기준점 갱신으로 알게 됩니다. 전달됨은 봤다는 뜻이 아닙니다.
      if (ctx.actionType !== 'notify' || s !== 'requested') return fail('conflict');
      const meta = { reportRef: command.reportRef, payload: command.detail ? { detail: command.detail } : undefined };
      return command.status === 'delivered'
        ? move('accepted', 'delivery_receipt', {}, meta)
        : move('failed', 'delivery_receipt', { lastError: command.detail ?? 'undelivered' }, meta);
    }

    case 'snooze': {
      // 연기는 알림 건만 받습니다. 연기 간격(기본 7일)은 장주기 알림용이라 매일 도는 길안내를 일주일 멈추게 하므로, 길안내 건은 오늘 건을 취소하는 길만 둡니다.
      if (!canSnoozeFrom(s, ctx.actionType)) return fail('conflict');
      if (current.snoozeCount >= ctx.policy.maxSnoozes) return fail('snooze_limit');
      return move('snoozed', 'user', {
        snoozedUntil: new Date(ctx.now.getTime() + ctx.policy.snoozeS * 1000),
        snoozeCount: current.snoozeCount + 1,
      }, { commandRef: command.commandRef });
    }

    case 'wake':
      if (s !== 'snoozed' || !current.snoozedUntil || current.snoozedUntil.getTime() > ctx.now.getTime()) return fail(s === 'snoozed' ? 'not_yet' : 'conflict');
      return move('planned', 'system', { snoozedUntil: null, dueAt: current.snoozedUntil, expiresAt: new Date(current.snoozedUntil.getTime() + EXPIRY_MS) });

    case 'confirm_now':
      // 폰에서 "지금 출발". 연기 중이거나 예정인 건을 바로 판정 대상으로 올립니다.
      if (s !== 'planned' && s !== 'snoozed') return fail('conflict');
      return move('due', 'user', { snoozedUntil: null }, { commandRef: command.commandRef });

    case 'cancel':
      if (['succeeded', 'cancelled', 'expired'].includes(s)) return fail('conflict');
      // 길안내 건의 requested 이후 취소는 차량에 취소 요청을 보내고 확인을 기다려야 합니다. 그 확인은 vehicle_report(cancelled)로 옵니다.
      // 알림 건은 차량 동작이 없으므로 전달된 뒤에도 바로 취소합니다. 확인을 기다릴 상대가 없습니다.
      if (ACTIVE_STATUSES.includes(s) && ctx.actionType === 'navigate' && command.reason !== 'consent_revoked') return fail('conflict');
      return move('cancelled', command.commandRef ? 'user' : 'system', { cancelReason: command.reason, snoozedUntil: null }, { commandRef: command.commandRef });

    case 'retry':
      if (!RETRYABLE_STATUSES.includes(s)) return fail('conflict');
      if (current.dueAt.getTime() + RETRY_WINDOW_MS <= ctx.now.getTime()) return fail('retry_window_passed');
      // 같은 실행 건에서 attempt를 올리고 due로 돌아갑니다. 판정 루프가 새 차량 작업을 내고 request_issued로 requested를 만듭니다.
      return move('due', 'user', { attempt: current.attempt + 1, lastError: null, vehicleActionRef: null, presentationRef: null, cancelRequestedAt: null, expiresAt: new Date(ctx.now.getTime() + EXPIRY_MS) }, { commandRef: command.commandRef });

    case 'expire':
      if (s !== 'planned' && s !== 'due' && s !== 'requested' && !(s === 'accepted' && ctx.actionType === 'notify')) return fail('conflict');
      if (!current.expiresAt || current.expiresAt.getTime() > ctx.now.getTime()) return fail('not_yet');
      return move('expired', 'system');

    case 'mark_unconfirmed':
      if (s !== 'in_progress') return fail('conflict');
      if (current.statusChangedAt.getTime() + UNCONFIRMED_MS > ctx.now.getTime()) return fail('not_yet');
      return move('unconfirmed', 'system');
  }
}

function event(
  execution: ExecutionState, from: ExecutionStatus | null, to: ExecutionStatus, source: EventSource, at: Date, receivedAt: Date,
  meta: { commandRef?: string; reportRef?: string; payload?: Record<string, unknown> } = {},
): ExecutionEvent {
  return {
    executionId: execution.id, fromStatus: from, toStatus: to, source,
    commandRef: meta.commandRef ?? null, reportRef: meta.reportRef ?? null, at, receivedAt, payload: meta.payload ?? null,
  };
}

export interface AllowedUserCommands {
  /** "다음에". 알림 건만, 예정 단계와 전달 뒤에, 최대 횟수 안에서. 길안내 건은 항상 false */
  snooze: boolean;
  /** 취소. 차량에 요청한 뒤라면 취소 요청을 보내고 확인을 기다립니다. 이미 취소 요청을 보낸 건은 다시 누를 수 없습니다 */
  cancel: boolean;
  /** "다시 시도". 실패·확인 안 됨·만료 건에서 예정 시각 +3시간 안에만 */
  retry: boolean;
  /** "지금 출발". 예정·연기 건을 바로 판정 대상으로 */
  confirmNow: boolean;
}

/** "다음에"를 받는 상태. 알림 건만: 예정 단계(planned·due), 화면에 보낸 뒤(requested), 전달된 뒤(accepted). 길안내 건은 받지 않습니다(위 snooze 주석). */
export function canSnoozeFrom(status: ExecutionStatus, actionType: ActionType): boolean {
  if (actionType !== 'notify') return false;
  return status === 'planned' || status === 'due' || status === 'requested' || status === 'accepted';
}

/** 화면이 어떤 버튼을 보여줄지. transition과 같은 규칙이며, 버튼을 숨겨도 서버는 다시 검사합니다. */
export function allowedUserCommands(execution: ExecutionState, now: Date, policy: NotificationPolicy, actionType: ActionType = 'navigate'): AllowedUserCommands {
  const s = execution.status;
  return {
    snooze: canSnoozeFrom(s, actionType) && execution.snoozeCount < policy.maxSnoozes,
    cancel: !['succeeded', 'cancelled', 'expired'].includes(s) && !(ACTIVE_STATUSES.includes(s) && execution.cancelRequestedAt !== null),
    retry: RETRYABLE_STATUSES.includes(s) && execution.dueAt.getTime() + RETRY_WINDOW_MS > now.getTime(),
    confirmNow: s === 'planned' || s === 'snoozed',
  };
}
