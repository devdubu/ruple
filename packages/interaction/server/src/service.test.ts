import { beforeEach, describe, expect, it } from 'vitest';
import { InteractionError } from './errors';
import { MemoryInteractionStore } from './memory-store';
import { publishOutbox, reportBody, routeFor, type PeerClient } from './outbox';
import { InteractionService, nextActionStatus, type Actor, type CancelRequester } from './service';

// M5·M6: M4의 요청 받기, 차량 화면의 가져가기·보고, 알림 전달, M4로 넘길 outbox.
const EXECUTION = 'aaaaaaaa-1111-4222-8333-444444444444';
const ROUTINE = 'bbbbbbbb-1111-4222-8333-444444444444';
const ACTION = 'cccccccc-1111-4222-8333-444444444444';
const PRESENTATION = 'dddddddd-1111-4222-8333-444444444444';
const EVENT = 'eeeeeeee-1111-4222-8333-444444444444';
const car: Actor = { subjectRef: 'dev-user', deviceRef: 'dev-car', vehicleRef: 'dev-vehicle', dataMode: 'test' };
const phone: Actor = { subjectRef: 'dev-user', deviceRef: 'dev-phone', vehicleRef: 'dev-vehicle', dataMode: 'test' };
/** M4가 보낸 서버 사이 호출(지금은 개발 신원) */
const m4: CancelRequester = { subjectRef: 'automation', serverCall: true };
const target = { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' };
const request = (overrides: Record<string, unknown> = {}) => ({
  eventId: EVENT, eventType: 'VehicleActionRequest', occurredAt: '2026-11-03T22:25:00.000Z', executionId: EXECUTION, routineId: ROUTINE, routineVersion: 1,
  subjectRef: 'dev-user', vehicleRef: 'dev-vehicle', dataMode: 'test', attempt: 0, dueAt: '2026-11-03T22:30:00.000Z', expiresAt: '2026-11-04T01:30:00.000Z',
  target, routineName: '회사까지 길안내', vehicleActionRef: ACTION, action: { type: 'navigate', target }, ...overrides,
});
const reminder = (overrides: Record<string, unknown> = {}) => ({
  eventId: EVENT, eventType: 'PresentationRequest', occurredAt: '2026-11-03T00:50:00.000Z', executionId: EXECUTION, routineId: ROUTINE, routineVersion: 1,
  subjectRef: 'dev-user', vehicleRef: 'dev-vehicle', dataMode: 'test', attempt: 0, dueAt: '2026-11-03T01:00:00.000Z', expiresAt: '2026-11-03T04:00:00.000Z',
  target, routineName: '세차 알림', presentationRef: PRESENTATION, kind: 'reminder', message: '세차한 지 3개월이 지났어요', targetPolicy: 'any', ...overrides,
});

describe('InteractionService', () => {
  let store: MemoryInteractionStore;
  let service: InteractionService;
  let nowIso = '2026-11-03T22:25:01.000Z';
  const clock = { now: () => new Date(nowIso) };
  const failure = async (promise: Promise<unknown>) => {
    try { await promise; } catch (error) { return error instanceof InteractionError ? error.code : error; }
    throw new Error('expected failure');
  };
  beforeEach(() => { store = new MemoryInteractionStore(); service = new InteractionService(store, clock); nowIso = '2026-11-03T22:25:01.000Z'; });

  it('stores a vehicle action once per event, hands it to the car as sent, and forwards each report to automation', async () => {
    expect(await service.receiveVehicleAction(request())).toEqual({ status: 201, body: { vehicleActionId: ACTION, executionRef: EXECUTION, status: 'received' } });
    expect((await service.receiveVehicleAction(request())).status).toBe(200);
    expect(store.snapshot().actions).toHaveLength(1);

    expect(await failure(service.listVehicleActions({ ...car, vehicleRef: null }))).toBe('invalid'); // 차량이 없는 호출은 400
    const [sent] = await service.listVehicleActions(car);
    expect(sent).toMatchObject({ id: ACTION, status: 'sent', routineName: '회사까지 길안내', dueAt: '2026-11-03T22:30:00.000Z', target });
    expect(store.snapshot().actions[0]).toMatchObject({ status: 'sent', deviceRef: 'dev-car', sentAt: new Date(nowIso) });

    const accepted = await service.reportVehicleAction(car, ACTION, { reportRef: '11111111-2222-4333-8444-555555555555', status: 'accepted', reportedAt: '2026-11-03T22:25:03.000Z' });
    expect(accepted.status).toBe(201);
    expect(accepted.body).toMatchObject({ status: 'accepted' });
    expect((await service.reportVehicleAction(car, ACTION, { reportRef: '11111111-2222-4333-8444-555555555555', status: 'accepted' })).status).toBe(200);
    expect(await failure(service.reportVehicleAction(car, ACTION, { reportRef: '11111111-2222-4333-8444-555555555556', status: 'succeeded' }))).toBe('state_conflict');
    await service.reportVehicleAction(car, ACTION, { reportRef: '11111111-2222-4333-8444-555555555557', status: 'in_progress', sdkEvent: 'route_started' });
    await service.reportVehicleAction(car, ACTION, { reportRef: '11111111-2222-4333-8444-555555555558', status: 'succeeded', sdkEvent: 'destination_arrived' });
    expect(await service.listVehicleActions(car)).toEqual([]);
    expect(await failure(service.reportVehicleAction({ ...car, subjectRef: 'other' }, ACTION, { reportRef: '11111111-2222-4333-8444-555555555559', status: 'failed' }))).toBe('not_found');

    const outbox = store.snapshot().outbox;
    expect(outbox.map((o) => [o.eventType, o.payload.status])).toEqual([['VehicleActionReport', 'accepted'], ['VehicleActionReport', 'in_progress'], ['VehicleActionReport', 'succeeded']]);
    expect(outbox[0].payload).toMatchObject({ executionRef: EXECUTION, subjectRef: 'dev-user', reportRef: '11111111-2222-4333-8444-555555555555', reportedAt: '2026-11-03T22:25:03.000Z' });
    expect(routeFor(outbox[0])).toEqual({ method: 'POST', path: `/api/v1/executions/${EXECUTION}/reports` });
    expect(reportBody(outbox[0])).toEqual({ reportRef: '11111111-2222-4333-8444-555555555555', subjectRef: 'dev-user', kind: 'vehicle_report', status: 'accepted', reportedAt: '2026-11-03T22:25:03.000Z' });
  });

  it('cancels an action the car has not fetched yet and only acknowledges one already handed over', async () => {
    await service.receiveVehicleAction(request());
    const cancel = { eventId: 'ffffffff-1111-4222-8333-444444444444', eventType: 'ExecutionCancelRequested', occurredAt: nowIso, executionId: EXECUTION, reason: 'user_cancel', vehicleActionRef: ACTION };
    expect(await service.cancelRequest(cancel, m4)).toMatchObject({ status: 200, body: { outcome: 'cancelled', status: 'cancelled' } });
    expect(store.snapshot().outbox.map((o) => o.payload.status)).toEqual(['cancelled']);
    expect(await service.cancelRequest(cancel, m4)).toMatchObject({ status: 200, body: { outcome: 'already_final' } });

    store = new MemoryInteractionStore(); service = new InteractionService(store, clock);
    await service.receiveVehicleAction(request());
    await service.listVehicleActions(car);
    expect(await service.cancelRequest({ ...cancel, vehicleActionRef: null }, m4)).toMatchObject({ status: 202, body: { outcome: 'forwarded', status: 'sent', cancelRequestedAt: nowIso } });
    expect(store.snapshot().outbox).toHaveLength(0);
    expect(await failure(service.cancelRequest({ ...cancel, executionId: ROUTINE, vehicleActionRef: null }, m4))).toBe('not_found');
  });

  it('lets only the owner or a server call ask to cancel, and only the car that took an action report on it', async () => {
    await service.receiveVehicleAction(request());
    await service.listVehicleActions(car);
    const cancel = { eventId: 'ffffffff-1111-4222-8333-444444444444', eventType: 'ExecutionCancelRequested', occurredAt: nowIso, executionId: EXECUTION, reason: 'user_cancel', vehicleActionRef: ACTION };
    // 다른 사용자는 실행 건 ID를 알아도 취소 요청을 남기지 못한다. 남기면 차량 화면이 그대로 취소를 확정한다.
    expect(await failure(service.cancelRequest(cancel, { subjectRef: 'other', serverCall: false }))).toBe('not_found');
    expect(store.snapshot().actions[0].cancelRequestedAt).toBeNull();
    // 차량 신원이 없는 호출(폰)이나 다른 차량은 그 작업을 보고하지 못한다.
    expect(await failure(service.reportVehicleAction({ ...phone, vehicleRef: null }, ACTION, { reportRef: '11111111-2222-4333-8444-555555555560', status: 'accepted' }))).toBe('not_found');
    expect(await failure(service.reportVehicleAction({ ...car, vehicleRef: 'other-vehicle' }, ACTION, { reportRef: '11111111-2222-4333-8444-555555555561', status: 'accepted' }))).toBe('not_found');
    expect(store.snapshot().outbox).toHaveLength(0);
    // 작업 주인 자신의 요청은 받는다.
    expect(await service.cancelRequest(cancel, { subjectRef: 'dev-user', serverCall: false })).toMatchObject({ status: 202, body: { outcome: 'forwarded' } });
  });

  it('shows the car a cancel request on an action it already took and confirms the cancel through its report', async () => {
    await service.receiveVehicleAction(request());
    const [taken] = await service.listVehicleActions(car);
    expect(taken.cancelRequestedAt).toBeNull();
    await service.reportVehicleAction(car, ACTION, { reportRef: '11111111-2222-4333-8444-555555555555', status: 'accepted' });

    const requestedAt = nowIso;
    const cancel = { eventId: 'ffffffff-1111-4222-8333-444444444444', eventType: 'ExecutionCancelRequested', occurredAt: nowIso, executionId: EXECUTION, reason: 'user_cancel', vehicleActionRef: ACTION };
    expect(await service.cancelRequest(cancel, m4)).toMatchObject({ status: 202, body: { outcome: 'forwarded', status: 'accepted', cancelRequestedAt: requestedAt } });
    nowIso = '2026-11-03T22:26:00.000Z';
    // 같은 요청이 다시 와도 처음 시각을 지킨다. 작업은 아직 열려 있고 차량 화면에 취소 요청 시각이 보인다.
    expect(await service.cancelRequest(cancel, m4)).toMatchObject({ status: 202, body: { cancelRequestedAt: requestedAt } });
    const [pending] = await service.listVehicleActions(car);
    expect(pending).toMatchObject({ id: ACTION, status: 'accepted', cancelRequestedAt: requestedAt });
    expect(store.snapshot().outbox).toHaveLength(1); // accepted 보고뿐. 취소는 아직 확정이 아니다.

    const cancelled = await service.reportVehicleAction(car, ACTION, { reportRef: '11111111-2222-4333-8444-555555555556', status: 'cancelled', sdkEvent: 'route_cancelled' });
    expect(cancelled).toMatchObject({ status: 201, body: { status: 'cancelled', cancelRequestedAt: requestedAt } });
    expect(await service.listVehicleActions(car)).toEqual([]);
    expect(store.snapshot().outbox.map((o) => o.payload.status)).toEqual(['accepted', 'cancelled']);
    expect(await service.cancelRequest(cancel, m4)).toMatchObject({ status: 200, body: { outcome: 'already_final', status: 'cancelled' } });
  });

  it('marks a reminder delivered when the first device fetches it and reports delivery once', async () => {
    expect((await service.receivePresentation(reminder())).status).toBe(201);
    expect((await service.receivePresentation(reminder())).status).toBe(200);
    nowIso = '2026-11-03T01:00:30.000Z';
    const [shown] = await service.listPresentations(phone, 'phone');
    expect(shown).toMatchObject({ executionRef: EXECUTION, kind: 'reminder', message: '세차한 지 3개월이 지났어요', routineName: '세차 알림', status: 'delivered' });
    const again = await service.listPresentations(car, 'car');
    expect(again).toHaveLength(1);
    const snapshot = store.snapshot();
    expect(snapshot.devices.map((d) => [d.deviceRef, d.kind])).toEqual([['dev-phone', 'phone'], ['dev-car', 'car']]);
    expect(snapshot.deliveries).toHaveLength(2);
    expect(snapshot.outbox.map((o) => [o.eventType, o.payload.status])).toEqual([['DeliveryReceipt', 'delivered']]);
    expect(reportBody(snapshot.outbox[0])).toMatchObject({ kind: 'delivery_receipt', status: 'delivered', subjectRef: 'dev-user' });
    nowIso = '2026-11-03T05:00:00.000Z';
    expect(await service.listPresentations(phone, 'phone')).toEqual([]); // 만료 뒤에는 주지 않습니다
    expect(await failure(service.listPresentations({ ...phone, deviceRef: null }, 'phone'))).toBe('invalid');
  });

  it('rejects malformed events and keeps the status machine forward-only', async () => {
    expect(await failure(service.receiveVehicleAction(request({ action: { type: 'notify' } })))).toBe('invalid');
    expect(await failure(service.receiveVehicleAction(request({ vehicleActionRef: 'not-a-uuid' })))).toBe('invalid');
    expect(await failure(service.receivePresentation(reminder({ kind: 'proposal' })))).toBe('invalid');
    expect(nextActionStatus('received', 'accepted')).toBe('accepted');
    expect(nextActionStatus('sent', 'in_progress')).toBe('in_progress');
    expect(nextActionStatus('accepted', 'succeeded')).toBeNull();
    expect(nextActionStatus('succeeded', 'failed')).toBeNull();
    expect(nextActionStatus('in_progress', 'cancelled')).toBe('cancelled');
  });

  it('publishes reports to automation, retries silence and settles 4xx', async () => {
    await service.receiveVehicleAction(request());
    await service.listVehicleActions(car);
    await service.reportVehicleAction(car, ACTION, { reportRef: '11111111-2222-4333-8444-555555555555', status: 'accepted' });
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    let answer: number | null = null;
    const automation: PeerClient = { async send(route, body) { if (answer === null) throw new Error('timeout'); calls.push({ path: route.path, body }); return { status: answer }; } };
    expect(await publishOutbox(store, automation, clock)).toMatchObject({ claimed: 1, failed: 1 });
    expect(store.snapshot().outbox[0]).toMatchObject({ attempts: 1, publishedAt: null, lastError: 'timeout' });
    answer = 200;
    expect(await publishOutbox(store, automation, clock)).toMatchObject({ claimed: 1, published: 1 });
    expect(calls[0]).toMatchObject({ path: `/api/v1/executions/${EXECUTION}/reports`, body: { kind: 'vehicle_report', status: 'accepted' } });
    expect(await publishOutbox(store, automation, clock)).toMatchObject({ claimed: 0 });
  });
});
