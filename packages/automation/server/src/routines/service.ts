import { randomUUID } from 'node:crypto';
import { computeExpiresAt, createPlanned, transition, type ExecutionState } from '../domain/execution';
import { DEFAULT_POLICY } from '../domain/policy';
import { nextDueAt, validateSchedule, type Schedule } from '../domain/schedule';
import type { Clock } from '../domain/time';
import { parseApprovalRequest, toCreateInput, type ApprovalResult } from './approvals';
import { appendReaction, reactionOf, routineReactionOf } from '../outbox/reactions';
import { baselineSchedule, parseBaselineUpdate, type BaselineResult } from './baselines';
import { runCommand } from './command-runner';
import { RoutineError } from './errors';
import { nextPlannableDueAt } from './planning';
import type {
  ApprovedFrom, CommandKind, DataMode, ExecutionOwner, PlaceTarget, ReceiptResult, RoutineAction, RoutineKind, RoutineRecord,
  RoutineSource, RoutineStore, RoutineTarget, RoutineUnitOfWork, RoutineVersionRecord, StateTarget,
} from './types';

// M3 루틴 관리 서비스. 승인·직접 등록·수정·켜기끄기·삭제·건너뛰기를 처리하고, 바뀐 루틴에 맞게 planned 실행 건을 갱신합니다.
// 모든 명령은 command_ref로 중복을 막습니다. 같은 요청이 다시 오면 처음 응답을 그대로 돌려주고, 내용이 다르면 거부합니다.

export interface Actor {
  subjectRef: string;
  deviceRef: string | null;
  vehicleRef: string | null;
  dataMode: DataMode;
}

export interface RoutineView {
  id: string;
  name: string;
  kind: RoutineKind;
  status: 'active' | 'inactive';
  source: RoutineSource;
  version: number;
  target: RoutineTarget;
  schedule: Schedule;
  action: RoutineAction;
  /** 다음 예정 시각(UTC ISO). 꺼져 있거나 더 남은 회차가 없으면 null */
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRoutineInput {
  commandRef: string;
  name?: string;
  kind: RoutineKind;
  target: unknown;
  schedule: unknown;
  action: unknown;
  source: RoutineSource;
  proposalRef?: string;
  proposalVersion?: number;
  /** 승인한 기기 종류. 트랙 A 서버가 대신 등록하면 null */
  approvedFrom: ApprovedFrom | null;
  userEdited?: boolean;
  /** 승인 당시 조건의 사본(트랙 A 응답 ID·조건). 직접 등록은 없음 */
  conditions?: unknown;
}

export interface UpdateRoutineInput {
  commandRef: string;
  seenVersion: number;
  name?: string;
  target?: unknown;
  schedule?: unknown;
  changeNote?: string;
}

export interface ToggleRoutineInput { commandRef: string; seenVersion: number; active: boolean }
export interface DeleteRoutineInput { commandRef: string; seenVersion: number }
export interface SkipNextInput { commandRef: string }

export { RoutineError, type RoutineErrorCode } from './errors';

const MAX_NAME = 60;

export class RoutineService {
  constructor(private readonly store: RoutineStore, private readonly clock: Clock) {}

  async list(actor: Actor): Promise<RoutineView[]> {
    return this.store.transaction(async (uow) => {
      const routines = await uow.listRoutines(actor.subjectRef);
      const open = await uow.listOpenExecutions(routines.map((r) => r.id));
      const views: RoutineView[] = [];
      for (const routine of routines) {
        const version = await uow.findVersion(routine.id, routine.currentVersion);
        if (!version) continue;
        views.push(toView(routine, version, open.filter((e) => e.routineId === routine.id)));
      }
      return views;
    });
  }

  async get(actor: Actor, routineId: string): Promise<RoutineView> {
    return this.store.transaction(async (uow) => {
      const { routine, version } = await this.load(uow, actor, routineId);
      return toView(routine, version, await uow.listOpenExecutions([routine.id]));
    });
  }

  /** 화면에서 제안 승인 또는 직접 등록. 새 루틴은 버전 1로 켜진 상태이고 다음 실행 건이 바로 잡힙니다. */
  create(actor: Actor, input: CreateRoutineInput): Promise<ReceiptResult> {
    return this.command(actor, input.commandRef, 'approve_or_create_routine', input, null, async (uow, now) => ({
      status: 201, body: await this.register(uow, actor, input, now),
    }));
  }

  /**
   * 트랙 A 서버의 등록 요청(ApproveOrCreateRoutine). 본문의 사용자·자료 모드는 호출 신원과 같아야 합니다.
   * 같은 commandRef(approval:<응답 ID>)가 다시 오면 처음 결과를 그대로 돌려주므로 트랙 A의 재전송이 루틴을 두 번 만들지 않습니다.
   * 같은 제안을 다른 commandRef로 다시 승인하면 409(state_conflict)입니다.
   */
  async approve(actor: Actor, body: unknown): Promise<ReceiptResult> {
    const request = parseApprovalRequest(body);
    if (request.userId !== actor.subjectRef) throw new RoutineError('invalid', 'userId does not match the caller');
    if (request.dataMode !== actor.dataMode) throw new RoutineError('invalid', 'dataMode does not match the caller');
    const owner: Actor = { ...actor, vehicleRef: request.vehicleId ?? actor.vehicleRef };
    return this.command(owner, request.commandRef, 'approve_or_create_routine', request, null, async (uow, now) => {
      const routine = await this.register(uow, owner, toCreateInput(request), now);
      const body: ApprovalResult<RoutineView> = { outcome: 'succeeded', routineRef: routine.id, routineVersion: routine.version, routine };
      return { status: 201, body };
    });
  }

  /**
   * 트랙 A의 기준점 갱신 사건. 승인된 장주기·정비 루틴의 일정을 새 기준 방문에 맞춰 새 버전으로 바꿉니다.
   * 사건의 루틴 버전이 현재 버전보다 크면(우리가 모르는 버전) 409, 작거나 같으면 적용합니다. "마지막 방문" 사실은 버전과 무관하기 때문입니다.
   */
  async applyBaseline(actor: Actor, body: unknown): Promise<ReceiptResult> {
    const event = parseBaselineUpdate(body);
    if (event.userId !== actor.subjectRef) throw new RoutineError('invalid', 'userId does not match the caller');
    if (event.dataMode !== actor.dataMode) throw new RoutineError('invalid', 'dataMode does not match the caller');
    return this.command(actor, event.commandRef, 'update_routine', event, event.routineRef, async (uow, now) => {
      const { routine, version: current } = await this.load(uow, actor, event.routineRef);
      if (event.routineVersion > routine.currentVersion) throw new RoutineError('state_conflict', 'unknown routine version');
      const schedule = baselineSchedule(current, event);
      const conditions = { ...(current.conditions && typeof current.conditions === 'object' ? current.conditions : {}), baseline: event };
      const { version, open } = await this.revise(uow, routine, { ...current, schedule, conditions }, 'baseline_updated', event.commandRef, now);
      const routineView = toView(routine, version, open);
      const result: BaselineResult<RoutineView> = { outcome: 'applied', routineRef: routine.id, routineVersion: version.version, routine: routineView };
      return { status: 200, body: result };
    });
  }

  private async register(uow: RoutineUnitOfWork, actor: Actor, input: CreateRoutineInput, now: Date): Promise<RoutineView> {
    const target = validateTarget(input.kind, input.target);
    const schedule = parseSchedule(input.schedule);
    const action = validateAction(input.kind, input.action);
    if (action.type === 'navigate' && 'poiId' in target && !target.poiId) throw new RoutineError('invalid', 'navigation needs a place with poiId');
    if (input.source === 'proposal' && !input.proposalRef) throw new RoutineError('invalid', 'proposalRef is required for proposal approvals');
    if (input.source === 'manual' && input.proposalRef) throw new RoutineError('invalid', 'manual routines do not reference a proposal');
    if (input.proposalRef && await uow.findRoutineByProposal(actor.subjectRef, input.proposalRef)) {
      throw new RoutineError('state_conflict', 'proposal already approved');
    }
    const name = normalizeName(input.name) ?? defaultName(target, action);
    const routine: RoutineRecord = {
      id: randomUUID(), subjectRef: actor.subjectRef, vehicleRef: actor.vehicleRef, dataMode: actor.dataMode,
      name, kind: input.kind, currentVersion: 1, status: 'active', source: input.source,
      proposalRef: input.proposalRef ?? null, proposalVersion: input.proposalVersion ?? null, deletedAt: null,
      createdAt: now, updatedAt: now,
    };
    const version: RoutineVersionRecord = {
      routineId: routine.id, version: 1, target, schedule, conditions: input.conditions ?? null, action,
      approvedAt: now, approvedFrom: input.approvedFrom, userEdited: input.userEdited ?? input.source === 'manual',
      changeNote: null, commandRef: input.commandRef,
    };
    await uow.insertRoutine(routine, version);
    const planned = await this.plan(uow, routine, version, now, now);
    await uow.appendOutbox(routineChanged(routine, now));
    return toView(routine, version, planned ? [planned] : []);
  }

  /** 이름·목적지·일정 수정. 새 버전을 만들고 이전 버전의 예정 실행 건은 취소합니다. */
  update(actor: Actor, routineId: string, input: UpdateRoutineInput): Promise<ReceiptResult> {
    return this.command(actor, input.commandRef, 'update_routine', input, routineId, async (uow, now) => {
      const { routine, version: current } = await this.load(uow, actor, routineId);
      if (input.seenVersion !== routine.currentVersion) throw new RoutineError('version_conflict');
      const target = input.target === undefined ? current.target : validateTarget(routine.kind, input.target);
      const schedule = input.schedule === undefined ? current.schedule : parseSchedule(input.schedule);
      const name = normalizeName(input.name);
      const definitionChanged = input.target !== undefined || input.schedule !== undefined;
      if (!definitionChanged && (name === undefined || name === routine.name)) throw new RoutineError('invalid', 'nothing to update');
      if (name !== undefined) routine.name = name;
      if (!definitionChanged) {
        routine.updatedAt = now;
        await uow.updateRoutine(routine);
        await uow.appendOutbox(routineChanged(routine, now));
        return { status: 200, body: toView(routine, current, await uow.listOpenExecutions([routine.id])) };
      }
      const { version, open } = await this.revise(uow, routine, { ...current, target, schedule, userEdited: true }, input.changeNote ?? null, input.commandRef, now);
      return { status: 200, body: toView(routine, version, open) };
    });
  }

  toggle(actor: Actor, routineId: string, input: ToggleRoutineInput): Promise<ReceiptResult> {
    return this.command(actor, input.commandRef, 'toggle_routine', input, routineId, async (uow, now) => {
      const { routine, version } = await this.load(uow, actor, routineId);
      if (input.seenVersion !== routine.currentVersion) throw new RoutineError('version_conflict');
      const next = input.active ? 'active' : 'inactive';
      let open = await uow.listOpenExecutions([routine.id]);
      if (routine.status !== next) {
        const previous = routine.status;
        routine.status = next;
        routine.updatedAt = now;
        await uow.updateRoutine(routine);
        if (next === 'inactive') {
          open = await this.cancelOpen(uow, open, 'routine_changed', now);
        } else {
          const planned = await this.plan(uow, routine, version, now, now);
          if (planned) open = [...open, planned];
        }
        await uow.appendOutbox(routineChanged(routine, now));
        await appendReaction(uow, routine, routineReactionOf(previous, next), now);
      }
      return { status: 200, body: toView(routine, version, open) };
    });
  }

  /** 삭제는 표시만 합니다. 지난 실행 기록은 루틴 이름을 보여주기 위해 남습니다. */
  remove(actor: Actor, routineId: string, input: DeleteRoutineInput): Promise<ReceiptResult> {
    return this.command(actor, input.commandRef, 'delete_routine', input, routineId, async (uow, now) => {
      const { routine } = await this.load(uow, actor, routineId);
      if (input.seenVersion !== routine.currentVersion) throw new RoutineError('version_conflict');
      routine.status = 'deleted';
      routine.deletedAt = now;
      routine.updatedAt = now;
      await uow.updateRoutine(routine);
      await this.cancelOpen(uow, await uow.listOpenExecutions([routine.id]), 'routine_deleted', now);
      await uow.appendOutbox(routineChanged(routine, now));
      await appendReaction(uow, routine, 'routine_deleted', now);
      return { status: 200, body: { id: routine.id, status: 'deleted', deletedAt: now.toISOString() } };
    });
  }

  /** 다음 예정 실행 건 하나를 건너뛰고 그다음 회차를 잡습니다. 루틴 버전은 그대로입니다. */
  skipNext(actor: Actor, routineId: string, input: SkipNextInput): Promise<ReceiptResult> {
    return this.command(actor, input.commandRef, 'execution_command', input, routineId, async (uow, now) => {
      const { routine, version } = await this.load(uow, actor, routineId);
      if (routine.status !== 'active') throw new RoutineError('state_conflict', 'routine is off');
      const open = await uow.listOpenExecutions([routine.id]);
      const next = open.filter((e) => e.status === 'planned' || e.status === 'due').sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())[0];
      if (!next) throw new RoutineError('state_conflict', 'no planned execution to skip');
      const result = transition(next, { type: 'cancel', reason: 'user_skip', commandRef: input.commandRef }, { now, actionType: version.action.type, policy: DEFAULT_POLICY });
      if (!result.ok) throw new RoutineError('state_conflict', result.code);
      await uow.updateExecution(result.execution, result.event);
      await appendReaction(uow, routine, reactionOf(result.event, result.execution), now);
      const remaining = open.filter((e) => e.id !== next.id);
      const planned = await this.plan(uow, routine, version, next.dueAt, now);
      return { status: 200, body: toView(routine, version, planned ? [...remaining, planned] : remaining) };
    });
  }

  private command(
    actor: Actor, commandRef: string, kind: CommandKind, payload: unknown, targetRef: string | null,
    work: (uow: RoutineUnitOfWork, now: Date) => Promise<ReceiptResult>,
  ): Promise<ReceiptResult> {
    return runCommand(this.store, this.clock, { subjectRef: actor.subjectRef, deviceRef: actor.deviceRef, commandRef, kind, targetRef, payload }, work);
  }

  private async load(uow: RoutineUnitOfWork, actor: Actor, routineId: string) {
    const routine = await uow.findRoutine(actor.subjectRef, routineId);
    if (!routine || routine.status === 'deleted') throw new RoutineError('not_found');
    const version = await uow.findVersion(routine.id, routine.currentVersion);
    if (!version) throw new RoutineError('not_found', 'current version is missing');
    return { routine, version };
  }

  /** 정의(목적지·일정·조건)가 바뀐 새 버전을 만들고, 이전 버전의 예정 실행 건을 취소한 뒤 켜져 있으면 다음 회차를 다시 잡습니다. */
  private async revise(
    uow: RoutineUnitOfWork, routine: RoutineRecord, next: Pick<RoutineVersionRecord, 'target' | 'schedule' | 'conditions' | 'action'> & { userEdited?: boolean },
    changeNote: string | null, commandRef: string, now: Date,
  ): Promise<{ version: RoutineVersionRecord; open: ExecutionState[] }> {
    const version: RoutineVersionRecord = {
      routineId: routine.id, version: routine.currentVersion + 1, target: next.target, schedule: next.schedule, conditions: next.conditions, action: next.action,
      approvedAt: now, approvedFrom: null, userEdited: next.userEdited ?? false, changeNote, commandRef,
    };
    await uow.insertVersion(version);
    routine.currentVersion = version.version;
    routine.updatedAt = now;
    await uow.updateRoutine(routine);
    let open = await this.cancelOpen(uow, await uow.listOpenExecutions([routine.id]), 'routine_changed', now);
    if (routine.status === 'active') {
      const planned = await this.plan(uow, routine, version, now, now);
      if (planned) open = [...open, planned];
    }
    await uow.appendOutbox(routineChanged(routine, now));
    return { version, open };
  }

  /** after 이후 아직 쓰지 않은 첫 회차에 planned 실행 건을 만듭니다(planning.ts). 시간 일정이 아니거나 남은 회차가 없으면 만들지 않습니다. */
  private async plan(uow: RoutineUnitOfWork, routine: RoutineRecord, version: RoutineVersionRecord, after: Date, now: Date): Promise<ExecutionState | null> {
    const dueAt = await nextPlannableDueAt(uow, routine, version.schedule, after);
    if (!dueAt) return null;
    const { execution, event } = createPlanned({
      id: randomUUID(), routineId: routine.id, routineVersion: version.version, dueAt,
      expiresAt: computeExpiresAt(dueAt, nextDueAt(version.schedule, dueAt)), now,
    });
    const owner: ExecutionOwner = { subjectRef: routine.subjectRef, vehicleRef: routine.vehicleRef, dataMode: routine.dataMode };
    await uow.insertExecution(execution, owner, event);
    return execution;
  }

  /**
   * 루틴이 바뀌거나 꺼지거나 지워질 때 열린 실행 건을 닫습니다.
   * 예정 단계의 건은 바로 취소합니다. 길안내 건을 이미 차량에 요청한 뒤라면 상태를 바꾸지 않고 취소 요청 사건만 남기며,
   * 그 건은 차량 보고(cancelled)가 와야 취소로 확정됩니다.
   * 알림 건은 차량 동작이 없어 화면에 보낸 뒤(requested)나 전달된 뒤(accepted)에도 바로 취소합니다. 확인을 기다릴 상대가 없고,
   * 화면은 실행 건 상태를 보므로 카드가 내려갑니다. 트랙 A가 방문을 감지해 기준점을 갱신하면 이 길로 떠 있던 알림이 닫힙니다.
   * action 종류는 그 건이 속한 버전에서 읽습니다. 사용자가 버전을 바꾸며 action을 바꿨을 수 있기 때문입니다.
   */
  private async cancelOpen(uow: RoutineUnitOfWork, open: ExecutionState[], reason: 'routine_changed' | 'routine_deleted', now: Date): Promise<ExecutionState[]> {
    const kept: ExecutionState[] = [];
    for (const execution of open) {
      const version = await uow.findVersion(execution.routineId, execution.routineVersion);
      const actionType = version?.action.type ?? 'navigate';
      const result = transition(execution, { type: 'cancel', reason }, { now, actionType, policy: DEFAULT_POLICY });
      if (result.ok) {
        await uow.updateExecution(result.execution, result.event);
        continue;
      }
      await uow.appendOutbox({ aggregateKind: 'execution', aggregateId: execution.id, eventType: 'ExecutionCancelRequested', payload: { executionId: execution.id, reason }, createdAt: now });
      kept.push(execution);
    }
    return kept;
  }
}

function toView(routine: RoutineRecord, version: RoutineVersionRecord, open: ExecutionState[]): RoutineView {
  const upcoming = open
    .filter((e) => e.routineId === routine.id && (e.status === 'planned' || e.status === 'due' || e.status === 'snoozed'))
    .map((e) => (e.status === 'snoozed' && e.snoozedUntil ? e.snoozedUntil : e.dueAt))
    .sort((a, b) => a.getTime() - b.getTime())[0];
  return {
    id: routine.id, name: routine.name, kind: routine.kind, status: routine.status === 'inactive' ? 'inactive' : 'active',
    source: routine.source, version: routine.currentVersion, target: version.target, schedule: version.schedule, action: version.action,
    nextRunAt: routine.status === 'active' && upcoming ? upcoming.toISOString() : null,
    createdAt: routine.createdAt.toISOString(), updatedAt: routine.updatedAt.toISOString(),
  };
}

function routineChanged(routine: RoutineRecord, now: Date) {
  return {
    aggregateKind: 'routine' as const, aggregateId: routine.id, eventType: 'RoutineStateChanged',
    payload: { routineId: routine.id, subjectRef: routine.subjectRef, version: routine.currentVersion, status: routine.status },
    createdAt: now,
  };
}

/** 도메인 검증 오류를 요청 오류(400)로 바꿉니다. 그대로 두면 500으로 새어 나갑니다. */
function parseSchedule(value: unknown): Schedule {
  try { return validateSchedule(value); }
  catch (error) { throw new RoutineError('invalid', error instanceof Error ? error.message : 'schedule'); }
}

function normalizeName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > MAX_NAME) throw new RoutineError('invalid', 'name');
  return trimmed;
}

// 🚧 루틴 이름 규칙은 계약 미정. 기본값은 길안내 "{장소명}까지 길안내", 알림 "{장소명} 알림". 이름 없는 장소는 주소를 씁니다.
function defaultName(target: RoutineTarget, action: RoutineAction): string {
  if (!('poiId' in target)) return `${target.subject} 알림`;
  const place = target.name.trim() || target.address;
  return action.type === 'navigate' ? `${place}까지 길안내` : `${place} 알림`;
}

function validateTarget(kind: RoutineKind, value: unknown): RoutineTarget {
  if (!value || typeof value !== 'object') throw new RoutineError('invalid', 'target');
  if (kind === 'movement') {
    const t = value as Partial<PlaceTarget>;
    const poiId = t.poiId === undefined ? null : t.poiId;
    if ((poiId !== null && (typeof poiId !== 'string' || !poiId)) || typeof t.name !== 'string' || typeof t.address !== 'string') throw new RoutineError('invalid', 'target');
    if (!t.name.trim() && !t.address.trim()) throw new RoutineError('invalid', 'target needs a name or an address');
    if (t.placeId !== undefined && (typeof t.placeId !== 'string' || !t.placeId)) throw new RoutineError('invalid', 'target.placeId');
    if (t.category !== undefined && !['HOME', 'OFFICE', 'OTHER'].includes(t.category)) throw new RoutineError('invalid', 'target.category');
    for (const coord of [t.latitude, t.longitude]) if (coord !== undefined && (typeof coord !== 'number' || !Number.isFinite(coord))) throw new RoutineError('invalid', 'target coordinates');
    return {
      ...(t.placeId ? { placeId: t.placeId } : {}), poiId, name: t.name, address: t.address,
      ...(t.category ? { category: t.category } : {}),
      ...(t.latitude !== undefined ? { latitude: t.latitude } : {}), ...(t.longitude !== undefined ? { longitude: t.longitude } : {}),
    };
  }
  const t = value as Partial<StateTarget>;
  if (typeof t.subject !== 'string' || !t.subject) throw new RoutineError('invalid', 'target.subject');
  return { subject: t.subject };
}

function validateAction(kind: RoutineKind, value: unknown): RoutineAction {
  if (!value || typeof value !== 'object') throw new RoutineError('invalid', 'action');
  const a = value as { type?: unknown; message?: unknown };
  if (a.type === 'navigate') {
    if (kind !== 'movement') throw new RoutineError('invalid', 'navigate needs a place');
    return { type: 'navigate' };
  }
  if (a.type === 'notify') {
    if (a.message !== undefined && (typeof a.message !== 'string' || a.message.length > 200)) throw new RoutineError('invalid', 'action.message');
    return { type: 'notify', ...(typeof a.message === 'string' ? { message: a.message } : {}) };
  }
  throw new RoutineError('invalid', 'action.type');
}
