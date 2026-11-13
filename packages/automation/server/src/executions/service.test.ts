import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRoutineStore } from '../routines/memory-store';
import { RoutineError, RoutineService, type Actor, type CreateRoutineInput } from '../routines/service';
import { runEvaluationCycle } from '../scheduler/evaluate';
import { ExecutionService, decodeCursor, encodeCursor, type ExecutionView } from './service';

const KST = 'Asia/Seoul';
const actor: Actor = { subjectRef: 'dev-user', deviceRef: 'dev-phone', vehicleRef: 'dev-vehicle', dataMode: 'test' };
const stranger: Actor = { ...actor, subjectRef: 'other-user' };
const office = { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' };
const commute = (commandRef: string, extra: Partial<CreateRoutineInput> = {}): CreateRoutineInput => ({
  commandRef, kind: 'movement', target: office, schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: KST },
  action: { type: 'navigate' }, source: 'manual', approvedFrom: 'phone', ...extra,
});

describe('ExecutionService', () => {
  let store: MemoryRoutineStore;
  let routines: RoutineService;
  let service: ExecutionService;
  let nowIso: string;
  const clock = { now: () => new Date(nowIso) };
  let counter = 0;
  const cycle = () => runEvaluationCycle(store, clock, { newId: () => `id-${++counter}` });
  const failure = async (promise: Promise<unknown>) => {
    try { await promise; } catch (error) { return error instanceof RoutineError ? error.code : error; }
    throw new Error('expected failure');
  };
  const firstExecutionId = () => store.snapshot().executions[0].id;
  const body = (result: { body: unknown }) => result.body as ExecutionView;

  beforeEach(() => {
    store = new MemoryRoutineStore(); routines = new RoutineService(store, clock); service = new ExecutionService(store, clock); counter = 0;
    nowIso = '2026-11-03T09:00:00.000Z'; // 화요일 18:00 KST
  });

  it('lists today by the local day and keeps active runs from other days', async () => {
    await routines.create(actor, commute('cmd-1', { schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '18:30', tz: KST } }));
    await routines.create(actor, commute('cmd-2', { target: { ...office, poiId: 'TEST-POI-0003', name: '헬스장' } })); // 내일 07:30
    const today = await service.listToday(actor);
    expect(today.map((e) => [e.routineName, e.dueAt, e.status])).toEqual([['회사까지 길안내', '2026-11-03T09:30:00.000Z', 'planned']]);
    expect(today[0].allowed).toEqual({ snooze: false, cancel: true, retry: false, confirmNow: true }); // 길안내 건은 연기 없음
    expect(today[0].timeline).toEqual([{ status: 'planned', at: '2026-11-03T09:00:00.000Z', source: 'system' }]);

    // 18:30 건을 차량에 요청한 뒤 날이 바뀌어도 진행 중이면 오늘 목록에 남습니다.
    nowIso = '2026-11-03T09:25:00.000Z';
    await cycle();
    nowIso = '2026-11-03T15:30:00.000Z'; // 수요일 00:30 KST
    const next = await service.listToday(actor);
    expect(next.map((e) => [e.routineName, e.status])).toEqual([['회사까지 길안내', 'requested'], ['헬스장까지 길안내', 'planned']]);
    expect(next[0].allowed).toEqual({ snooze: false, cancel: true, retry: false, confirmNow: false });
    expect(await service.listToday(stranger)).toEqual([]);
    expect(await failure(service.listToday(actor, 'Mars/Olympus'))).toBe('invalid');
  });

  it('snoozes a reminder within the policy limit, refuses after it, and refuses snooze on guidance runs outright', async () => {
    await routines.create(actor, commute('cmd-0'));
    expect(await failure(service.snooze(actor, firstExecutionId(), { commandRef: 'cmd-nav' }))).toBe('state_conflict');
    store = new MemoryRoutineStore(); routines = new RoutineService(store, clock); service = new ExecutionService(store, clock);
    await routines.create(actor, commute('cmd-1', { action: { type: 'notify', message: '세차한 지 3개월이 지났어요' } }));
    const id = firstExecutionId();
    const snoozed = body(await service.snooze(actor, id, { commandRef: 'cmd-s1' }));
    expect(snoozed).toMatchObject({ status: 'snoozed', snoozeCount: 1, snoozedUntil: '2026-11-10T09:00:00.000Z', dueAt: '2026-11-03T22:30:00.000Z' });
    expect(snoozed.allowed).toEqual({ snooze: false, cancel: true, retry: false, confirmNow: true });
    expect(await service.snooze(actor, id, { commandRef: 'cmd-s1' })).toEqual({ status: 200, body: snoozed });
    expect(await failure(service.snooze(actor, id, { commandRef: 'cmd-s2' }))).toBe('state_conflict'); // snoozed에서는 다시 연기 못 함

    const woken = body(await service.confirmNow(actor, id, { commandRef: 'cmd-c1' }));
    expect(woken.status).toBe('due');
    expect(await failure(service.snooze(stranger, id, { commandRef: 'cmd-x' }))).toBe('not_found');
    // 세 번 연기한 건은 더 연기할 수 없습니다.
    const state = store.snapshot().executions[0];
    await store.transaction(async (uow) => uow.updateExecution({ ...state, status: 'planned', snoozeCount: 3 }, { executionId: id, fromStatus: 'due', toStatus: 'planned', source: 'system', commandRef: null, reportRef: null, at: clock.now(), receivedAt: clock.now(), payload: null }));
    expect((await service.get(actor, id)).allowed.snooze).toBe(false);
    expect(await failure(service.snooze(actor, id, { commandRef: 'cmd-s3' }))).toBe('state_conflict');
  });

  it('cancels a planned run immediately but only requests cancellation after the vehicle was asked', async () => {
    await routines.create(actor, commute('cmd-1'));
    const id = firstExecutionId();
    nowIso = '2026-11-03T22:25:00.000Z';
    await cycle();
    expect((await service.get(actor, id)).status).toBe('requested');
    const requested = await service.cancel(actor, id, { commandRef: 'cmd-k1' });
    expect(requested.status).toBe(202);
    expect(body(requested)).toMatchObject({ status: 'requested', cancelRequestedAt: nowIso, allowed: { cancel: false } });
    expect(store.snapshot().outbox.map((o) => o.eventType)).toEqual(['RoutineStateChanged', 'VehicleActionRequest', 'ExecutionCancelRequested']);
    expect(await failure(service.retry(actor, id, { commandRef: 'cmd-r1' }))).toBe('state_conflict');
    // 요청 중에 다시 눌러도 차량에 두 번 보내지 않습니다. 같은 commandRef는 영수증 재생, 새 commandRef는 충돌.
    expect((await service.cancel(actor, id, { commandRef: 'cmd-k1' })).status).toBe(202);
    expect(await failure(service.cancel(actor, id, { commandRef: 'cmd-k4' }))).toBe('state_conflict');
    expect(store.snapshot().outbox.filter((o) => o.eventType === 'ExecutionCancelRequested')).toHaveLength(1);
    // 상태 전이가 아니므로 이력과 상태 시각은 그대로입니다.
    expect((await service.get(actor, id)).timeline?.map((t) => t.status)).toEqual(['planned', 'due', 'requested']);
    // 차량이 취소를 보고하면 그때 취소됩니다.
    await service.applyReport(actor, id, { reportRef: 'rep-cancel-1', kind: 'vehicle_report', status: 'cancelled' });
    expect(await service.get(actor, id)).toMatchObject({ status: 'cancelled', cancelReason: 'user_cancel', cancelRequestedAt: nowIso });

    await routines.create(actor, commute('cmd-2', { target: { ...office, poiId: 'TEST-POI-0003', name: '헬스장' } }));
    const planned = store.snapshot().executions.find((e) => e.status === 'planned')!;
    const cancelled = await service.cancel(actor, planned.id, { commandRef: 'cmd-k2' });
    expect(cancelled.status).toBe(200);
    expect(body(cancelled)).toMatchObject({ status: 'cancelled', cancelReason: 'user_cancel', allowed: { snooze: false, cancel: false, retry: false, confirmNow: false } });
    expect(await failure(service.cancel(actor, planned.id, { commandRef: 'cmd-k3' }))).toBe('state_conflict');
  });

  it('retries a failed run within the window and refuses when the routine is off or the window passed', async () => {
    await routines.create(actor, commute('cmd-1'));
    const id = firstExecutionId();
    nowIso = '2026-11-03T22:25:00.000Z';
    await cycle();
    await store.transaction(async (uow) => {
      const current = (await uow.findExecution(actor.subjectRef, id))!;
      await uow.updateExecution({ ...current, status: 'failed', lastError: 'nav unavailable', statusChangedAt: clock.now() },
        { executionId: id, fromStatus: 'requested', toStatus: 'failed', source: 'vehicle_report', commandRef: null, reportRef: 'rep-1', at: clock.now(), receivedAt: clock.now(), payload: null });
    });
    const failed = await service.get(actor, id);
    expect(failed.allowed.retry).toBe(true);
    expect(failed.timeline?.map((t) => t.status)).toEqual(['planned', 'due', 'requested', 'failed']);

    const retried = body(await service.retry(actor, id, { commandRef: 'cmd-r1' }));
    expect(retried).toMatchObject({ status: 'due', attempt: 1, lastError: null });
    await cycle();
    expect((await service.get(actor, id)).status).toBe('requested');
    expect(store.snapshot().outbox.filter((o) => o.eventType === 'VehicleActionRequest')).toHaveLength(2);

    // 예정 +3시간이 지나면 다시 시도하지 않습니다.
    await store.transaction(async (uow) => {
      const current = (await uow.findExecution(actor.subjectRef, id))!;
      await uow.updateExecution({ ...current, status: 'unconfirmed', statusChangedAt: clock.now() },
        { executionId: id, fromStatus: 'requested', toStatus: 'unconfirmed', source: 'system', commandRef: null, reportRef: null, at: clock.now(), receivedAt: clock.now(), payload: null });
    });
    nowIso = '2026-11-04T01:31:00.000Z';
    expect((await service.get(actor, id)).allowed.retry).toBe(false);
    expect(await failure(service.retry(actor, id, { commandRef: 'cmd-r2' }))).toBe('state_conflict');

    // 꺼진 루틴의 건은 살리지 않습니다.
    nowIso = '2026-11-03T22:40:00.000Z';
    const routineId = store.snapshot().routines[0].id;
    await routines.toggle(actor, routineId, { commandRef: 'cmd-t1', seenVersion: 1, active: false });
    expect(await failure(service.retry(actor, id, { commandRef: 'cmd-r3' }))).toBe('state_conflict');
  });

  it('pages past runs newest first with a keyset cursor', async () => {
    await routines.create(actor, commute('cmd-1'));
    const routineId = store.snapshot().routines[0].id;
    // 지난 평일 여섯 번을 succeeded로 적어 둡니다. 오늘(11-03) 건은 지난 실행이 아닙니다.
    const days = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-11-02', '2026-11-03'];
    await store.transaction(async (uow) => {
      for (const [i, day] of days.entries()) {
        const dueAt = new Date(`${day}T07:30:00+09:00`);
        const execution = {
          id: `00000000-0000-4000-8000-00000000000${i}`, routineId, routineVersion: 1, dueAt, status: 'succeeded' as const, cancelReason: null, attempt: 0,
          snoozedUntil: null, snoozeCount: 0, expiresAt: null, vehicleActionRef: `va-${i}`, presentationRef: null, lastError: null, cancelRequestedAt: null, statusChangedAt: dueAt,
        };
        await uow.insertExecution(execution, { subjectRef: actor.subjectRef, vehicleRef: actor.vehicleRef, dataMode: actor.dataMode },
          { executionId: execution.id, fromStatus: null, toStatus: 'succeeded', source: 'vehicle_report', commandRef: null, reportRef: null, at: dueAt, receivedAt: dueAt, payload: null });
      }
    });
    const first = await service.listPast(actor, { limit: 4 });
    expect(first.items.map((e) => e.dueAt.slice(0, 10))).toEqual(['2026-11-01', '2026-10-29', '2026-10-28', '2026-10-27']);
    expect(first.items[0].timeline).toBeNull();
    expect(first.nextCursor).not.toBeNull();
    const second = await service.listPast(actor, { limit: 4, cursor: first.nextCursor! });
    expect(second.items.map((e) => e.dueAt.slice(0, 10))).toEqual(['2026-10-26', '2026-10-25']);
    expect(second.nextCursor).toBeNull();
    expect((await service.listPast(actor)).items).toHaveLength(6);
    expect(await failure(service.listPast(actor, { cursor: 'nope' }))).toBe('invalid');
    expect(await failure(service.listPast(actor, { limit: 0 }))).toBe('invalid');
    expect(decodeCursor(encodeCursor({ dueAt: new Date('2026-10-26T22:30:00.000Z'), id: first.items[0].id }))).toEqual({ dueAt: new Date('2026-10-26T22:30:00.000Z'), id: first.items[0].id });
  });

  it('uses the subject test clock for the day window', async () => {
    await routines.create(actor, commute('cmd-1'));
    await store.schedulerTransaction((uow) => uow.saveTestClock({ subjectRef: actor.subjectRef, mode: 'fixed', fixedAt: new Date('2026-11-04T00:00:00.000Z'), offsetS: null, updatedAt: clock.now() }));
    // 시험 시각이 수요일 09:00 KST이므로 수요일 07:30 건이 "오늘"입니다.
    expect((await service.listToday(actor)).map((e) => e.dueAt)).toEqual(['2026-11-03T22:30:00.000Z']);
  });
});
