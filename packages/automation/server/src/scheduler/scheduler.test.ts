import { beforeEach, describe, expect, it } from 'vitest';
import { ExecutionService } from '../executions/service';
import { MemoryRoutineStore } from '../routines/memory-store';
import { RoutineService, type Actor, type CreateRoutineInput } from '../routines/service';
import { runEvaluationCycle, subjectNow } from './evaluate';

const KST = 'Asia/Seoul';
const actor: Actor = { subjectRef: 'dev-user', deviceRef: 'dev-phone', vehicleRef: 'dev-vehicle', dataMode: 'test' };
const office = { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' };
const commute = (commandRef: string, extra: Partial<CreateRoutineInput> = {}): CreateRoutineInput => ({
  commandRef, kind: 'movement', target: office, schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: KST },
  action: { type: 'navigate' }, source: 'manual', approvedFrom: 'phone', ...extra,
});

describe('evaluation cycle', () => {
  let store: MemoryRoutineStore;
  let service: RoutineService;
  let nowIso: string;
  const clock = { now: () => new Date(nowIso) };
  let counter = 0;
  const newId = () => `id-${++counter}`;
  const cycle = () => runEvaluationCycle(store, clock, { newId });
  const executions = () => store.snapshot().executions.map((e) => ({ status: e.status, dueAt: e.dueAt.toISOString(), vehicleActionRef: e.vehicleActionRef, attempt: e.attempt }));
  const outboxTypes = () => store.snapshot().outbox.map((o) => o.eventType);

  beforeEach(() => {
    store = new MemoryRoutineStore(); service = new RoutineService(store, clock); counter = 0;
    nowIso = '2026-11-03T09:00:00.000Z'; // 화요일 18:00 KST
  });

  it('keeps one planned run per active routine and leaves it alone before the lead time', async () => {
    await service.create(actor, commute('cmd-1'));
    const first = await cycle();
    expect(first).toMatchObject({ routines: 1, planned: 0, due: 0, requested: 0 });
    expect(executions()).toEqual([{ status: 'planned', dueAt: '2026-11-03T22:30:00.000Z', vehicleActionRef: null, attempt: 0 }]);
    nowIso = '2026-11-03T22:19:59.000Z';
    expect((await cycle()).due).toBe(0);
  });

  it('moves a run to due at the lead time and sends one vehicle action request', async () => {
    await service.create(actor, commute('cmd-1'));
    nowIso = '2026-11-03T22:20:00.000Z';
    const summary = await cycle();
    expect(summary).toMatchObject({ due: 1, requested: 1, held: 0 });
    expect(executions()).toEqual([{ status: 'requested', dueAt: '2026-11-03T22:30:00.000Z', vehicleActionRef: 'id-1', attempt: 0 }]);
    const request = store.snapshot().outbox.find((o) => o.eventType === 'VehicleActionRequest');
    expect(request?.payload).toMatchObject({ vehicleActionRef: 'id-1', vehicleRef: 'dev-vehicle', subjectRef: 'dev-user', dataMode: 'test', action: { type: 'navigate', target: office } });
    // 다시 돌려도 중복 요청이 없습니다.
    expect(await cycle()).toMatchObject({ due: 0, requested: 0 });
    expect(outboxTypes().filter((t) => t === 'VehicleActionRequest')).toHaveLength(1);
  });

  it('holds a second guidance for the same vehicle until the first one finishes, then plans the next run', async () => {
    const a = (await service.create(actor, commute('cmd-1'))).body as { id: string };
    await service.create(actor, commute('cmd-2', { schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:40', tz: KST }, target: { ...office, poiId: 'TEST-POI-0003', name: '헬스장' } }));
    nowIso = '2026-11-03T22:30:00.000Z';
    expect(await cycle()).toMatchObject({ due: 2, requested: 1, held: 1 });
    expect(executions().map((e) => e.status)).toEqual(['requested', 'due']);
    // 첫 길안내가 끝나면(차량 보고는 M5 경계라 여기서는 상태를 직접 바꿉니다) 다음 판정에서 두 번째가 나갑니다.
    await store.transaction(async (uow) => {
      const [first] = await uow.listOpenExecutions([a.id]);
      await uow.updateExecution({ ...first, status: 'succeeded', statusChangedAt: new Date(nowIso) }, {
        executionId: first.id, fromStatus: 'requested', toStatus: 'succeeded', source: 'vehicle_report', commandRef: null, reportRef: 'r1',
        at: new Date(nowIso), receivedAt: new Date(nowIso), payload: null,
      });
    });
    nowIso = '2026-11-03T22:31:00.000Z';
    expect(await cycle()).toMatchObject({ requested: 1, held: 0, planned: 1 });
    const states = executions();
    expect(states.map((e) => e.status).sort()).toEqual(['planned', 'requested', 'succeeded']);
    expect(states.find((e) => e.status === 'planned')?.dueAt).toBe('2026-11-04T22:30:00.000Z');
  });

  it('does not let an open reminder on the same vehicle hold a guidance', async () => {
    // 장주기 알림(세차 등)은 폰에 뜨는 것이라 차량을 붙잡지 않습니다. 알림이 열려 있어도(전달 대기·전달됨) 길안내는 나갑니다.
    await service.create(actor, commute('cmd-1', {
      action: { type: 'notify' }, target: { ...office, poiId: 'TEST-POI-0009', name: '세차장' },
      schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:25', tz: KST },
    }));
    await service.create(actor, commute('cmd-2'));
    nowIso = '2026-11-03T22:30:00.000Z';
    expect(await cycle()).toMatchObject({ due: 2, requested: 2, held: 0 });
    expect(outboxTypes().filter((t) => t === 'PresentationRequest' || t === 'VehicleActionRequest').sort()).toEqual(['PresentationRequest', 'VehicleActionRequest']);
    // 알림이 폰에 전달된 뒤(accepted)에도 같다. 다음 날 길안내도 막히지 않는다.
    await store.transaction(async (uow) => {
      const reminder = (await uow.listOpenExecutions(store.snapshot().routines.map((r) => r.id))).find((e) => e.presentationRef);
      if (!reminder) throw new Error('reminder run missing');
      await uow.updateExecution({ ...reminder, status: 'accepted', statusChangedAt: new Date(nowIso) }, {
        executionId: reminder.id, fromStatus: 'requested', toStatus: 'accepted', source: 'delivery_receipt', commandRef: null, reportRef: 'd1',
        at: new Date(nowIso), receivedAt: new Date(nowIso), payload: null,
      });
    });
    const active = await store.schedulerTransaction((uow) => uow.listActiveExecutionsForVehicle('dev-vehicle'));
    expect(active.map((e) => e.vehicleActionRef === null)).toEqual([false]);
  });

  it('does not plan the same day again when the run ended before its time', async () => {
    const r = (await service.create(actor, commute('cmd-1'))).body as { id: string };
    nowIso = '2026-11-03T22:20:00.000Z'; // 수요일 07:20 KST, 예정 07:30
    await cycle();
    // 예정 시각보다 일찍 길안내가 끝납니다. 같은 07:30 회차를 다시 잡아 차량에 또 요청하면 안 됩니다.
    await store.transaction(async (uow) => {
      const [first] = await uow.listOpenExecutions([r.id]);
      await uow.updateExecution({ ...first, status: 'succeeded', statusChangedAt: new Date(nowIso) }, {
        executionId: first.id, fromStatus: 'requested', toStatus: 'succeeded', source: 'vehicle_report', commandRef: null, reportRef: 'r1',
        at: new Date(nowIso), receivedAt: new Date(nowIso), payload: null,
      });
    });
    nowIso = '2026-11-03T22:25:00.000Z';
    expect(await cycle()).toMatchObject({ planned: 1, requested: 0 });
    expect(executions().map((e) => [e.status, e.dueAt])).toEqual([['succeeded', '2026-11-03T22:30:00.000Z'], ['planned', '2026-11-04T22:30:00.000Z']]);
    expect(outboxTypes().filter((t) => t === 'VehicleActionRequest')).toHaveLength(1);
  });

  it('keeps a run the user cancelled for today cancelled and plans the next day', async () => {
    await service.create(actor, commute('cmd-1'));
    const [today] = store.snapshot().executions;
    await new ExecutionService(store, clock).cancel(actor, today.id, { commandRef: 'cmd-c' });
    expect(await cycle()).toMatchObject({ planned: 1 });
    expect(executions().map((e) => [e.status, e.dueAt])).toEqual([['cancelled', '2026-11-03T22:30:00.000Z'], ['planned', '2026-11-04T22:30:00.000Z']]);
    // 다음 판정에서도 그대로입니다.
    expect(await cycle()).toMatchObject({ planned: 0 });
  });

  it('expires a request nobody accepted and marks a silent guidance unconfirmed', async () => {
    await service.create(actor, commute('cmd-1'));
    nowIso = '2026-11-03T22:20:00.000Z';
    await cycle();
    nowIso = '2026-11-04T01:30:00.000Z'; // 예정 07:30 + 3시간
    expect(await cycle()).toMatchObject({ expired: 1, planned: 1 });
    expect(executions().map((e) => e.status).sort()).toEqual(['expired', 'planned']);

    const fresh = new MemoryRoutineStore(); store = fresh; service = new RoutineService(fresh, clock);
    nowIso = '2026-11-03T22:20:00.000Z';
    await service.create(actor, commute('cmd-1'));
    await cycle();
    await store.transaction(async (uow) => {
      const [e] = await uow.listOpenExecutions([store.snapshot().routines[0].id]);
      await uow.updateExecution({ ...e, status: 'in_progress', statusChangedAt: new Date(nowIso) }, {
        executionId: e.id, fromStatus: 'requested', toStatus: 'in_progress', source: 'vehicle_report', commandRef: null, reportRef: 'r1',
        at: new Date(nowIso), receivedAt: new Date(nowIso), payload: null,
      });
    });
    nowIso = '2026-11-04T01:20:00.000Z';
    expect(await cycle()).toMatchObject({ unconfirmed: 1, planned: 1 });
  });

  it('wakes a snoozed run at its snoozed time and requests it again', async () => {
    const r = (await service.create(actor, commute('cmd-1'))).body as { id: string };
    await store.transaction(async (uow) => {
      const [e] = await uow.listOpenExecutions([r.id]);
      await uow.updateExecution({ ...e, status: 'snoozed', snoozedUntil: new Date('2026-11-10T22:30:00.000Z'), snoozeCount: 1, statusChangedAt: new Date(nowIso) }, {
        executionId: e.id, fromStatus: 'planned', toStatus: 'snoozed', source: 'user', commandRef: 'cmd-s', reportRef: null,
        at: new Date(nowIso), receivedAt: new Date(nowIso), payload: null,
      });
    });
    nowIso = '2026-11-10T22:30:00.000Z';
    expect(await cycle()).toMatchObject({ woken: 1, due: 1, requested: 1 });
    expect(executions()[0]).toMatchObject({ status: 'requested', dueAt: '2026-11-10T22:30:00.000Z' });
  });

  it('sends a presentation request for notify routines and waits on state schedules', async () => {
    nowIso = '2026-10-31T09:00:00.000Z'; // 다음 세차 예정 11-01 10:00 KST보다 앞에서 등록
    await service.create(actor, commute('cmd-1', {
      target: { ...office, poiId: 'TEST-POI-0005', name: '시험 세차장' }, action: { type: 'notify', message: '세차한 지 3개월' },
      schedule: { type: 'interval', every: { months: 3 }, anchor: '2026-08-01', time: '10:00', tz: KST },
    }));
    await service.create(actor, commute('cmd-2', { kind: 'state', target: { subject: 'engine_oil' }, action: { type: 'notify' }, schedule: { type: 'state', when: { metric: 'odometer_km', gte_since_last: 5000 } } }));
    nowIso = '2026-11-01T00:50:00.000Z'; // 11-01 09:50 KST, 예정 10:00
    const summary = await cycle();
    expect(summary).toMatchObject({ routines: 2, requested: 1, waiting: 0 });
    const request = store.snapshot().outbox.find((o) => o.eventType === 'PresentationRequest');
    expect(request?.payload).toMatchObject({ kind: 'reminder', message: '세차한 지 3개월', presentationRef: 'id-1' });
    // 상태형 루틴은 시간 예정이 없어 실행 건이 생기지 않습니다. 🚧 근거 조회 연결 전.
    expect(store.snapshot().executions).toHaveLength(1);
  });

  it('applies a test clock only to the test profile that owns it', async () => {
    expect(subjectNow(new Date('2026-11-03T09:00:00.000Z'), null).toISOString()).toBe('2026-11-03T09:00:00.000Z');
    expect(subjectNow(new Date('2026-11-03T09:00:00.000Z'), { subjectRef: 'x', mode: 'offset', fixedAt: null, offsetS: 3600, updatedAt: new Date() }).toISOString()).toBe('2026-11-03T10:00:00.000Z');
    await service.create(actor, commute('cmd-1'));
    const real: Actor = { ...actor, subjectRef: 'real-user', dataMode: 'real' };
    await service.create(real, commute('cmd-1'));
    await store.schedulerTransaction((uow) => uow.saveTestClock({ subjectRef: 'dev-user', mode: 'fixed', fixedAt: new Date('2026-11-03T22:25:00.000Z'), offsetS: null, updatedAt: new Date(nowIso) }));
    const summary = await cycle();
    expect(summary).toMatchObject({ routines: 2, due: 1, requested: 1 });
    const byUser = Object.fromEntries(store.snapshot().executions.map((e) => [e.subjectRef, e.status]));
    expect(byUser).toEqual({ 'dev-user': 'requested', 'real-user': 'planned' });
  });
});
