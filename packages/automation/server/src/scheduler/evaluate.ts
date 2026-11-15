import { randomUUID } from 'node:crypto';
import { canDispatchGuidance, computeExpiresAt, createPlanned, isWithinLeadTime, pendingTimeout, transition, type ExecutionState } from '../domain/execution';
import { resolvePolicy, type NotificationPolicy } from '../domain/policy';
import { nextDueAt } from '../domain/schedule';
import type { Clock } from '../domain/time';
import { appendReaction, reactionOf } from '../outbox/reactions';
import { nextPlannableDueAt } from '../routines/planning';
import type { RoutineRecord, RoutineStore, RoutineVersionRecord, SchedulerUnitOfWork, TestClockRecord } from '../routines/types';

// M4 판정 루프. 워커가 1분마다 부릅니다. 저장 규칙 문서의 "판정 루프"를 코드로 옮긴 것입니다.
//  1. 켜진 루틴마다 열린 실행 건이 없으면 아직 쓰지 않은 다음 회차에 planned를 만듭니다. 같은 날 끝났거나 사용자가 닫은 회차는 건너뜁니다.
//  2. 시계만 보고 되는 전이(깨우기·만료·미확인)를 적용합니다.
//  3. 예정 시각이 사전 알림 간격 안에 들어온 planned를 due로 바꿉니다. 🚧 차량 상태 조건(트랙 A 근거)은 아직 보지 않습니다.
//  4. due를 요청으로 바꿉니다. 길안내는 차량 작업 요청, 알림은 표시 요청을 outbox에 넣습니다. 한 차량에 길안내는 하나만 보냅니다.
// 시각은 주입한 시계이고, 시험 프로필(data_mode = test)은 test_clock이 있으면 그 시각을 씁니다.

export interface CycleSummary {
  routines: number;
  planned: number;
  woken: number;
  expired: number;
  unconfirmed: number;
  due: number;
  requested: number;
  /** 차량이 없거나 다른 길안내가 진행 중이라 요청을 미룬 수 */
  held: number;
  /** 근거가 필요해 아직 판정하지 않은 수(상태형 루틴) */
  waiting: number;
}

export interface EvaluateOptions {
  newId?: () => string;
}

export function subjectNow(real: Date, testClock: TestClockRecord | null): Date {
  if (!testClock) return real;
  if (testClock.mode === 'fixed' && testClock.fixedAt) return testClock.fixedAt;
  if (testClock.mode === 'offset' && testClock.offsetS !== null) return new Date(real.getTime() + testClock.offsetS * 1000);
  return real;
}

export async function runEvaluationCycle(store: RoutineStore, clock: Clock, options: EvaluateOptions = {}): Promise<CycleSummary> {
  const newId = options.newId ?? randomUUID;
  const summary: CycleSummary = { routines: 0, planned: 0, woken: 0, expired: 0, unconfirmed: 0, due: 0, requested: 0, held: 0, waiting: 0 };
  const real = clock.now();
  const entries = await store.schedulerTransaction((uow) => uow.listActiveRoutines());
  for (const { routine, version } of entries) {
    summary.routines += 1;
    // 루틴마다 트랜잭션 하나. 한 루틴의 실패가 다른 루틴을 막지 않습니다.
    await store.schedulerTransaction(async (uow) => {
      const now = routine.dataMode === 'test' ? subjectNow(real, await uow.getTestClock(routine.subjectRef)) : real;
      const policy = resolvePolicy(await uow.findPolicy(routine.subjectRef, routine.id));
      let open = await uow.listOpenExecutions([routine.id]);

      open = await applyTimeouts(uow, open, now, routine, version, policy, summary);

      if (!open.length) {
        const planned = await plan(uow, routine, version, now, newId);
        if (planned) { open = [planned]; summary.planned += 1; }
      }

      for (const execution of open) {
        if (!isWithinLeadTime(execution, now, policy)) continue;
        if (version.schedule.type === 'state') { summary.waiting += 1; continue; }
        const result = transition(execution, { type: 'mark_due' }, { now, actionType: version.action.type, policy });
        if (result.ok) {
          await uow.updateExecution(result.execution, result.event);
          Object.assign(execution, result.execution);
          summary.due += 1;
        }
      }

      for (const execution of open) {
        if (execution.status !== 'due') continue;
        const dispatched = await dispatch(uow, routine, version, execution, now, policy, newId);
        if (dispatched) summary.requested += 1; else summary.held += 1;
      }
    });
  }
  return summary;
}

async function applyTimeouts(
  uow: SchedulerUnitOfWork, open: ExecutionState[], now: Date, routine: RoutineRecord, version: RoutineVersionRecord, policy: NotificationPolicy, summary: CycleSummary,
): Promise<ExecutionState[]> {
  const kept: ExecutionState[] = [];
  for (const execution of open) {
    const command = pendingTimeout(execution, now, version.action.type);
    if (!command) { kept.push(execution); continue; }
    const result = transition(execution, command, { now, actionType: version.action.type, policy });
    if (!result.ok) { kept.push(execution); continue; }
    await uow.updateExecution(result.execution, result.event);
    await appendReaction(uow, routine, reactionOf(result.event, result.execution), now);
    if (command.type === 'wake') { summary.woken += 1; kept.push(result.execution); }
    else if (command.type === 'expire') summary.expired += 1;
    else summary.unconfirmed += 1;
  }
  return kept;
}

async function plan(uow: SchedulerUnitOfWork, routine: RoutineRecord, version: RoutineVersionRecord, after: Date, newId: () => string): Promise<ExecutionState | null> {
  const dueAt = await nextPlannableDueAt(uow, routine, version.schedule, after);
  if (!dueAt) return null;
  const { execution, event } = createPlanned({
    id: newId(), routineId: routine.id, routineVersion: version.version, dueAt,
    expiresAt: computeExpiresAt(dueAt, nextDueAt(version.schedule, dueAt)), now: after,
  });
  await uow.insertExecution(execution, { subjectRef: routine.subjectRef, vehicleRef: routine.vehicleRef, dataMode: routine.dataMode }, event);
  return execution;
}

async function dispatch(
  uow: SchedulerUnitOfWork, routine: RoutineRecord, version: RoutineVersionRecord, execution: ExecutionState, now: Date,
  policy: NotificationPolicy, newId: () => string,
): Promise<boolean> {
  const base = {
    executionId: execution.id, routineId: routine.id, routineVersion: version.version, subjectRef: routine.subjectRef,
    vehicleRef: routine.vehicleRef, dataMode: routine.dataMode, attempt: execution.attempt, dueAt: execution.dueAt.toISOString(),
    expiresAt: execution.expiresAt?.toISOString() ?? null, target: version.target, routineName: routine.name,
  };
  if (version.action.type === 'navigate') {
    // 차량을 모르면 보낼 곳이 없습니다. 같은 차량에 다른 길안내가 진행 중이면 그 건이 끝난 뒤 다음 판정에서 다시 봅니다.
    if (!routine.vehicleRef) return false;
    const active = (await uow.listActiveExecutionsForVehicle(routine.vehicleRef)).filter((e) => e.id !== execution.id);
    if (!canDispatchGuidance(active.map((e) => e.status))) return false;
    const vehicleActionRef = newId();
    await uow.appendOutbox({
      aggregateKind: 'execution', aggregateId: execution.id, eventType: 'VehicleActionRequest', createdAt: now,
      payload: { ...base, vehicleActionRef, action: { type: 'navigate', target: version.target } },
    });
    const result = transition(execution, { type: 'request_issued', vehicleActionRef }, { now, actionType: 'navigate', policy });
    if (!result.ok) return false;
    await uow.updateExecution(result.execution, result.event);
    Object.assign(execution, result.execution);
    return true;
  }
  const presentationRef = newId();
  await uow.appendOutbox({
    aggregateKind: 'execution', aggregateId: execution.id, eventType: 'PresentationRequest', createdAt: now,
    payload: { ...base, presentationRef, kind: 'reminder', message: version.action.message ?? null, targetPolicy: 'any' },
  });
  const result = transition(execution, { type: 'request_issued', presentationRef }, { now, actionType: 'notify', policy });
  if (!result.ok) return false;
  await uow.updateExecution(result.execution, result.event);
  Object.assign(execution, result.execution);
  return true;
}
