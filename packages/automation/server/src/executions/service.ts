import {
  ACTIVE_STATUSES, TERMINAL_STATUSES, allowedUserCommands, transition, type AllowedUserCommands, type EventSource, type ExecutionEvent, type ExecutionState,
  type ExecutionStatus,
} from '../domain/execution';
import { resolvePolicy } from '../domain/policy';
import { dayWindow, isValidTimeZone, type Clock } from '../domain/time';
import { appendReaction, reactionOf } from '../outbox/reactions';
import { runCommand } from '../routines/command-runner';
import { RoutineError } from '../routines/errors';
import type { Actor } from '../routines/service';
import type {
  ReceiptResult, RoutineAction, RoutineKind, RoutineRecord, RoutineStore, RoutineTarget, RoutineVersionRecord,
  SchedulerUnitOfWork, StoredExecution,
} from '../routines/types';
import { subjectNow } from '../scheduler/evaluate';

// M4·M6 실행 건 조회와 사용자 명령. "오늘"과 "지난 실행" 목록, 한 건의 타임라인, 연기·취소·다시 시도·지금 출발을 다룹니다.
// 상태 전이 규칙은 domain/execution의 transition이 정하고, 여기서는 사용자 소유 확인·명령 영수증·outbox만 더합니다.
// 시각은 주입한 시계이고, 시험 프로필(data_mode = test)은 test_clock이 있으면 그 시각을 씁니다(판정 루프와 같음).

export interface ExecutionView {
  id: string;
  routineId: string;
  routineVersion: number;
  routineName: string;
  kind: RoutineKind;
  action: RoutineAction;
  target: RoutineTarget;
  /** 예정 시각(UTC ISO). 연기한 건은 깨어날 시각이 아니라 원래 예정 시각 */
  dueAt: string;
  status: ExecutionStatus;
  attempt: number;
  snoozedUntil: string | null;
  snoozeCount: number;
  expiresAt: string | null;
  cancelReason: string | null;
  lastError: string | null;
  /** 차량에 취소 요청을 보낸 시각. 값이 있으면 "취소 요청 중"이며 차량 보고(cancelled)가 와야 취소됩니다 */
  cancelRequestedAt: string | null;
  statusChangedAt: string;
  /** 지금 이 사용자가 누를 수 있는 명령. 서버가 다시 검사하므로 화면은 버튼만 숨깁니다 */
  allowed: AllowedUserCommands;
  /** 전이 이력(at 오름차순). 지난 실행 목록에서는 비웁니다 */
  timeline: Array<{ status: ExecutionStatus; at: string; source: EventSource }> | null;
}

export interface PastPage { items: ExecutionView[]; nextCursor: string | null }
export interface ExecutionCommandInput { commandRef: string }

/**
 * interaction(M5·M6)이 전해 주는 보고. 차량 보고는 길안내 건의 접수·시작·종료·실패·취소, 전달 결과는 알림 건의 전달됨·전달 못 함.
 * reportRef는 보고 하나의 ID(차량 보고 ID 또는 전달 ID)이며 같은 값이 다시 오면 처음과 같게 처리합니다.
 */
export type ExecutionReportInput =
  | { reportRef: string; kind: 'vehicle_report'; status: 'accepted' | 'in_progress' | 'succeeded' | 'failed' | 'cancelled'; reportedAt?: string; detail?: string }
  | { reportRef: string; kind: 'delivery_receipt'; status: 'delivered' | 'undelivered'; reportedAt?: string; detail?: string };

const REPORT_REF = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** 🚧 화면 시간대. 로그인 설계가 기기 시간대를 주면 그 값을 씁니다. */
export const DEFAULT_TIME_ZONE = 'Asia/Seoul';
export const PAST_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

export class ExecutionService {
  constructor(private readonly store: RoutineStore, private readonly clock: Clock) {}

  /** 오늘 예정·진행·끝난 건과, 날짜와 상관없이 차량에 요청한 뒤 진행 중인 건. 예정 시각 오름차순 */
  async listToday(actor: Actor, timeZone = DEFAULT_TIME_ZONE): Promise<ExecutionView[]> {
    const tz = parseTimeZone(timeZone);
    return this.store.schedulerTransaction(async (uow) => {
      const now = await this.subjectTime(uow, actor);
      const { start, end } = dayWindow(now, tz);
      const today = await uow.listExecutionsForSubject(actor.subjectRef, { dueFrom: start, dueTo: end, order: 'asc' });
      const active = await uow.listExecutionsForSubject(actor.subjectRef, { statuses: ACTIVE_STATUSES, order: 'asc' });
      const seen = new Set(today.map((e) => e.id));
      const rows = [...today, ...active.filter((e) => !seen.has(e.id))].sort(byDueAsc);
      return this.views(uow, rows, now, true);
    });
  }

  /** 오늘보다 앞선 날의 끝난 건. (due_at, id) 내림차순 키셋 커서로 20건씩 */
  async listPast(actor: Actor, options: { timeZone?: string; cursor?: string; limit?: number } = {}): Promise<PastPage> {
    const tz = parseTimeZone(options.timeZone ?? DEFAULT_TIME_ZONE);
    const limit = parseLimit(options.limit);
    const before = options.cursor ? decodeCursor(options.cursor) : undefined;
    return this.store.schedulerTransaction(async (uow) => {
      const now = await this.subjectTime(uow, actor);
      const { start } = dayWindow(now, tz);
      const rows = await uow.listExecutionsForSubject(actor.subjectRef, { dueTo: start, statuses: TERMINAL_STATUSES, before, order: 'desc', limit: limit + 1 });
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        items: await this.views(uow, page, now, false),
        nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
      };
    });
  }

  get(actor: Actor, executionId: string): Promise<ExecutionView> {
    return this.store.schedulerTransaction(async (uow) => {
      const now = await this.subjectTime(uow, actor);
      const execution = await this.load(uow, actor, executionId);
      const [view] = await this.views(uow, [execution], now, true);
      return view;
    });
  }

  /** "다음에". 예정 단계의 건만, 정책의 간격·횟수 안에서 연기합니다. 차량에 요청한 뒤라면 먼저 취소해야 합니다. */
  snooze(actor: Actor, executionId: string, input: ExecutionCommandInput): Promise<ReceiptResult> {
    return this.command(actor, executionId, input, async (uow, now, execution, version, policy) => {
      const routine = await this.requireActiveRoutine(uow, actor, execution);
      const result = transition(execution, { type: 'snooze', commandRef: input.commandRef }, { now, actionType: version.action.type, policy });
      if (!result.ok) throw new RoutineError('state_conflict', result.code);
      await uow.updateExecution(result.execution, result.event);
      await appendReaction(uow, routine, reactionOf(result.event, result.execution), now);
      return { status: 200, body: await this.view(uow, { ...execution, ...result.execution }, now) };
    });
  }

  /** "지금 출발". 예정·연기 건을 바로 판정 대상으로 올립니다. 다음 판정 루프가 차량에 요청합니다. */
  confirmNow(actor: Actor, executionId: string, input: ExecutionCommandInput): Promise<ReceiptResult> {
    return this.command(actor, executionId, input, async (uow, now, execution, version, policy) => {
      await this.requireActiveRoutine(uow, actor, execution);
      const result = transition(execution, { type: 'confirm_now', commandRef: input.commandRef }, { now, actionType: version.action.type, policy });
      if (!result.ok) throw new RoutineError('state_conflict', result.code);
      await uow.updateExecution(result.execution, result.event);
      return { status: 200, body: await this.view(uow, { ...execution, ...result.execution }, now) };
    });
  }

  /**
   * 취소. 예정 단계는 바로 취소(200)하고, 길안내 건을 차량에 요청한 뒤라면 상태를 바꾸지 않고 취소 요청만 보냅니다(202).
   * 알림 건은 차량 동작이 없어 전달된 뒤에도 바로 취소(200)합니다.
   * 그 건은 차량 보고(cancelled)가 와야 취소로 확정됩니다. 저장과 전달은 다릅니다.
   * 취소 요청을 보낸 시각은 실행 건에 적어 화면이 "취소 요청 중"을 보여주고, 다시 눌러도 요청을 또 보내지 않습니다.
   */
  cancel(actor: Actor, executionId: string, input: ExecutionCommandInput): Promise<ReceiptResult> {
    return this.command(actor, executionId, input, async (uow, now, execution, version, policy) => {
      if (ACTIVE_STATUSES.includes(execution.status) && version.action.type === 'navigate') {
        if (execution.cancelRequestedAt) throw new RoutineError('state_conflict', 'cancel already requested');
        await uow.appendOutbox({
          aggregateKind: 'execution', aggregateId: execution.id, eventType: 'ExecutionCancelRequested', createdAt: now,
          payload: { executionId: execution.id, reason: 'user_cancel', commandRef: input.commandRef, vehicleActionRef: execution.vehicleActionRef },
        });
        await uow.markCancelRequested(execution.id, now);
        return { status: 202, body: await this.view(uow, { ...execution, cancelRequestedAt: now }, now) };
      }
      const result = transition(execution, { type: 'cancel', reason: 'user_cancel', commandRef: input.commandRef }, { now, actionType: version.action.type, policy });
      if (!result.ok) throw new RoutineError('state_conflict', result.code);
      await uow.updateExecution(result.execution, result.event);
      await this.react(uow, actor, execution, result);
      return { status: 200, body: await this.view(uow, { ...execution, ...result.execution }, now) };
    });
  }

  /** "다시 시도". 실패·확인 안 됨·만료 건을 같은 실행 건에서 attempt를 올려 다시 판정 대상으로 돌립니다. 예정 +3시간이 지나면 거부합니다. */
  retry(actor: Actor, executionId: string, input: ExecutionCommandInput): Promise<ReceiptResult> {
    return this.command(actor, executionId, input, async (uow, now, execution, version, policy) => {
      await this.requireActiveRoutine(uow, actor, execution);
      const result = transition(execution, { type: 'retry', commandRef: input.commandRef }, { now, actionType: version.action.type, policy });
      if (!result.ok) throw new RoutineError('state_conflict', result.code);
      await uow.updateExecution(result.execution, result.event);
      return { status: 200, body: await this.view(uow, { ...execution, ...result.execution }, now) };
    });
  }

  /**
   * interaction이 넘긴 보고를 실행 건 상태에 반영합니다. 사용자 명령이 아니라 명령 영수증 대신 reportRef로 중복을 막습니다.
   * 순서가 어긋난 보고(시작 전에 종료 등)는 409이고 저장하지 않습니다. 보고 시각이 있으면 전이 시각으로, 받은 시각은 따로 남깁니다.
   */
  async applyReport(actor: Actor, executionId: string, input: ExecutionReportInput): Promise<ReceiptResult> {
    if (typeof input.reportRef !== 'string' || !REPORT_REF.test(input.reportRef)) throw new RoutineError('invalid', 'reportRef');
    const reportedAt = input.reportedAt === undefined ? undefined : new Date(input.reportedAt);
    if (reportedAt && Number.isNaN(reportedAt.getTime())) throw new RoutineError('invalid', 'reportedAt');
    return this.store.schedulerTransaction(async (uow) => {
      const now = await this.subjectTime(uow, actor);
      const execution = await this.load(uow, actor, executionId);
      const version = await uow.findVersion(execution.routineId, execution.routineVersion);
      if (!version) throw new RoutineError('not_found', 'routine version is missing');
      const events = await uow.listExecutionEvents([execution.id]);
      if (events.some((e) => e.reportRef === input.reportRef)) return { status: 200, body: await this.view(uow, execution, now) };
      const policy = resolvePolicy(await uow.findPolicy(actor.subjectRef, execution.routineId));
      const command = input.kind === 'vehicle_report'
        ? { type: 'vehicle_report' as const, status: input.status, reportRef: input.reportRef, reportedAt, errorDetail: input.detail }
        : { type: 'delivery_receipt' as const, status: input.status, reportRef: input.reportRef, detail: input.detail };
      const result = transition(execution, command, { now, actionType: version.action.type, policy });
      if (!result.ok) throw new RoutineError('state_conflict', result.code);
      await uow.updateExecution(result.execution, result.event);
      await this.react(uow, actor, execution, result);
      return { status: 200, body: await this.view(uow, { ...execution, ...result.execution }, now) };
    });
  }

  /** 전이가 트랙 A에 알릴 반응이면 루틴을 찾아 outbox에 넣습니다. 시각은 전이 시각(보고에 시각이 있으면 그 시각). 루틴이 꺼져 있거나 삭제됐어도 보냅니다. */
  private async react(uow: SchedulerUnitOfWork, actor: Actor, execution: StoredExecution, result: { ok: true; execution: ExecutionState; event: ExecutionEvent }) {
    const reaction = reactionOf(result.event, result.execution);
    if (!reaction) return;
    const routine = await uow.findRoutine(actor.subjectRef, execution.routineId);
    if (routine) await appendReaction(uow, routine, reaction, result.event.at);
  }

  private command(
    actor: Actor, executionId: string, input: ExecutionCommandInput,
    work: (uow: SchedulerUnitOfWork, now: Date, execution: StoredExecution, version: RoutineVersionRecord, policy: ReturnType<typeof resolvePolicy>) => Promise<ReceiptResult>,
  ): Promise<ReceiptResult> {
    const envelope = { subjectRef: actor.subjectRef, deviceRef: actor.deviceRef, commandRef: input.commandRef, kind: 'execution_command' as const, targetRef: executionId, payload: input };
    return runCommand(this.store, this.clock, envelope, async (uow, real) => {
      const now = await this.subjectTime(uow, actor, real);
      const execution = await this.load(uow, actor, executionId);
      const version = await uow.findVersion(execution.routineId, execution.routineVersion);
      if (!version) throw new RoutineError('not_found', 'routine version is missing');
      const policy = resolvePolicy(await uow.findPolicy(actor.subjectRef, execution.routineId));
      return work(uow, now, execution, version, policy);
    });
  }

  private async load(uow: SchedulerUnitOfWork, actor: Actor, executionId: string): Promise<StoredExecution> {
    const execution = await uow.findExecution(actor.subjectRef, executionId);
    if (!execution) throw new RoutineError('not_found');
    return execution;
  }

  /** 꺼지거나 지운 루틴의 실행 건은 다시 살리지 않습니다. 취소는 허용합니다. */
  private async requireActiveRoutine(uow: SchedulerUnitOfWork, actor: Actor, execution: StoredExecution): Promise<RoutineRecord> {
    const routine = await uow.findRoutine(actor.subjectRef, execution.routineId);
    if (!routine || routine.status !== 'active') throw new RoutineError('state_conflict', 'routine is off');
    return routine;
  }

  private async subjectTime(uow: SchedulerUnitOfWork, actor: Actor, real = this.clock.now()): Promise<Date> {
    return actor.dataMode === 'test' ? subjectNow(real, await uow.getTestClock(actor.subjectRef)) : real;
  }

  private async view(uow: SchedulerUnitOfWork, execution: StoredExecution, now: Date): Promise<ExecutionView> {
    const [view] = await this.views(uow, [execution], now, true);
    return view;
  }

  private async views(uow: SchedulerUnitOfWork, rows: StoredExecution[], now: Date, withTimeline: boolean): Promise<ExecutionView[]> {
    const routines = new Map<string, RoutineRecord | null>();
    const versions = new Map<string, RoutineVersionRecord | null>();
    const events = withTimeline ? await uow.listExecutionEvents(rows.map((e) => e.id)) : [];
    const views: ExecutionView[] = [];
    for (const execution of rows) {
      if (!routines.has(execution.routineId)) routines.set(execution.routineId, await uow.findRoutine(execution.subjectRef, execution.routineId));
      const key = `${execution.routineId}#${execution.routineVersion}`;
      if (!versions.has(key)) versions.set(key, await uow.findVersion(execution.routineId, execution.routineVersion));
      const routine = routines.get(execution.routineId);
      const version = versions.get(key);
      if (!routine || !version) continue;
      const policy = resolvePolicy(await uow.findPolicy(execution.subjectRef, execution.routineId));
      views.push({
        id: execution.id, routineId: routine.id, routineVersion: version.version, routineName: routine.name, kind: routine.kind,
        action: version.action, target: version.target,
        dueAt: execution.dueAt.toISOString(), status: execution.status, attempt: execution.attempt,
        snoozedUntil: execution.snoozedUntil?.toISOString() ?? null, snoozeCount: execution.snoozeCount,
        expiresAt: execution.expiresAt?.toISOString() ?? null, cancelReason: execution.cancelReason, lastError: execution.lastError,
        cancelRequestedAt: execution.cancelRequestedAt?.toISOString() ?? null, statusChangedAt: execution.statusChangedAt.toISOString(),
        allowed: allowedUserCommands(execution, now, policy, version.action.type),
        timeline: withTimeline
          ? events.filter((e) => e.executionId === execution.id).map((e) => ({ status: e.toStatus, at: e.at.toISOString(), source: e.source }))
          : null,
      });
    }
    return views;
  }
}

const byDueAsc = (a: StoredExecution, b: StoredExecution) => a.dueAt.getTime() - b.dueAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function parseTimeZone(value: string): string {
  if (typeof value !== 'string' || !isValidTimeZone(value)) throw new RoutineError('invalid', 'timeZone');
  return value;
}

function parseLimit(value: number | undefined): number {
  if (value === undefined) return PAST_PAGE_SIZE;
  if (!Number.isInteger(value) || value < 1 || value > MAX_PAGE_SIZE) throw new RoutineError('invalid', 'limit');
  return value;
}

/** 커서는 마지막 항목의 (due_at, id)입니다. 불투명한 문자열이고 화면은 그대로 되돌려 보냅니다. */
export function encodeCursor(execution: { dueAt: Date; id: string }): string {
  return Buffer.from(`${execution.dueAt.toISOString()}|${execution.id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { dueAt: Date; id: string } {
  const [due, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const dueAt = new Date(due ?? '');
  if (!id || Number.isNaN(dueAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) throw new RoutineError('invalid', 'cursor');
  return { dueAt, id };
}

