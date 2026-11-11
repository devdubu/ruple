import { afterEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MemoryInteractionStore, type PeerClient } from '@ruple/interaction-server';
import { createApp } from './app';
import { OutboxRunner } from './outbox.module';

const development = { ...process.env, AUTH_MODE: 'development', DEV_USER_ID: 'dev-user', DEV_DEVICE_ID: 'dev-car', DEV_VEHICLE_ID: 'dev-vehicle' };
const EXECUTION = 'aaaaaaaa-1111-4222-8333-444444444444';
const target = { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' };
const vehicleRequest = {
  eventId: 'eeeeeeee-1111-4222-8333-444444444444', eventType: 'VehicleActionRequest', occurredAt: '2026-11-03T22:25:00.000Z', executionId: EXECUTION,
  routineId: 'bbbbbbbb-1111-4222-8333-444444444444', routineVersion: 1, subjectRef: 'dev-user', vehicleRef: 'dev-vehicle', dataMode: 'test', attempt: 0,
  dueAt: '2026-11-03T22:30:00.000Z', expiresAt: '2026-11-04T01:30:00.000Z', target, routineName: '회사까지 길안내',
  vehicleActionRef: 'cccccccc-1111-4222-8333-444444444444', action: { type: 'navigate', target },
};

describe('interaction-api standalone HTTP application', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => { await app?.close(); });

  async function boot(options: Parameters<typeof createApp>[0] = {}) {
    app = await createApp({ publishIntervalMs: 0, ...options });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  }

  it('boots without a DB, AI, or peer service and responds to an HTTP probe', async () => {
    await boot();
    const response = await app!.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'interaction-api' });
  });

  it('denies business endpoints under the default deny auth mode', async () => {
    await boot({ env: { ...process.env, AUTH_MODE: 'deny' } });
    expect((await app!.inject({ method: 'POST', url: '/api/v1/vehicle-actions', payload: vehicleRequest })).statusCode).toBe(401);
    expect((await app!.inject({ method: 'GET', url: '/api/v1/presentations' })).statusCode).toBe(401);
  });

  it('takes a vehicle action from automation, hands it to the car, records reports and publishes them back', async () => {
    const store = new MemoryInteractionStore();
    const sent: { path: string; body: Record<string, unknown> }[] = [];
    const automation: PeerClient = { async send(route, body) { sent.push({ path: route.path, body }); return { status: 200 }; } };
    await boot({ env: development, store, automation, clock: { now: () => new Date('2026-11-03T22:25:01.000Z') } });

    const received = await app!.inject({ method: 'POST', url: '/api/v1/vehicle-actions', payload: vehicleRequest });
    expect(received.statusCode).toBe(201);
    expect(received.json()).toEqual({ vehicleActionId: vehicleRequest.vehicleActionRef, executionRef: EXECUTION, status: 'received' });
    expect((await app!.inject({ method: 'POST', url: '/api/v1/vehicle-actions', payload: vehicleRequest })).statusCode).toBe(200);
    expect((await app!.inject({ method: 'POST', url: '/api/v1/vehicle-actions', payload: { ...vehicleRequest, extra: 1 } })).statusCode).toBe(400);

    const list = await app!.inject({ method: 'GET', url: '/api/v1/vehicle-actions' });
    expect(list.statusCode).toBe(200);
    expect(list.json().items[0]).toMatchObject({ id: vehicleRequest.vehicleActionRef, status: 'sent', routineName: '회사까지 길안내' });

    const url = `/api/v1/vehicle-actions/${vehicleRequest.vehicleActionRef}/reports`;
    const accepted = await app!.inject({ method: 'POST', url, payload: { reportRef: '11111111-2222-4333-8444-555555555555', status: 'accepted' } });
    expect(accepted.statusCode).toBe(201);
    expect((await app!.inject({ method: 'POST', url, payload: { reportRef: '11111111-2222-4333-8444-555555555555', status: 'accepted' } })).statusCode).toBe(200);
    expect((await app!.inject({ method: 'POST', url, payload: { reportRef: '11111111-2222-4333-8444-555555555556', status: 'succeeded' } })).statusCode).toBe(409);
    expect((await app!.inject({ method: 'POST', url, payload: { reportRef: 'bad', status: 'accepted' } })).statusCode).toBe(400);

    expect(await app!.get(OutboxRunner).tick()).toMatchObject({ claimed: 1, published: 1 });
    expect(sent).toEqual([{ path: `/api/v1/executions/${EXECUTION}/reports`, body: { reportRef: '11111111-2222-4333-8444-555555555555', subjectRef: 'dev-user', kind: 'vehicle_report', status: 'accepted', reportedAt: '2026-11-03T22:25:01.000Z' } }]);

    const cancel = await app!.inject({ method: 'POST', url: '/api/v1/vehicle-actions/cancel-requests', payload: { eventId: 'ffffffff-1111-4222-8333-444444444444', eventType: 'ExecutionCancelRequested', occurredAt: '2026-11-03T22:26:00.000Z', executionId: EXECUTION, reason: 'user_cancel', vehicleActionRef: vehicleRequest.vehicleActionRef } });
    expect(cancel.statusCode).toBe(202);
    expect(cancel.json()).toMatchObject({ outcome: 'forwarded' });
  });

  it('delivers a reminder to the first device that fetches it and reports the delivery', async () => {
    const store = new MemoryInteractionStore();
    await boot({ env: development, store, clock: { now: () => new Date('2026-11-03T01:00:30.000Z') } });
    const presentation = {
      eventId: 'eeeeeeee-1111-4222-8333-444444444445', eventType: 'PresentationRequest', occurredAt: '2026-11-03T00:50:00.000Z', executionId: EXECUTION,
      routineId: 'bbbbbbbb-1111-4222-8333-444444444444', routineVersion: 1, subjectRef: 'dev-user', vehicleRef: null, dataMode: 'test', attempt: 0,
      dueAt: '2026-11-03T01:00:00.000Z', expiresAt: null, target, routineName: '세차 알림', presentationRef: 'dddddddd-1111-4222-8333-444444444444', kind: 'reminder',
      message: '세차한 지 3개월이 지났어요', targetPolicy: 'any',
    };
    expect((await app!.inject({ method: 'POST', url: '/api/v1/presentations', payload: presentation })).statusCode).toBe(201);
    const list = await app!.inject({ method: 'GET', url: '/api/v1/presentations?device=car' });
    expect(list.statusCode).toBe(200);
    expect(list.json().items[0]).toMatchObject({ executionRef: EXECUTION, message: '세차한 지 3개월이 지났어요', status: 'delivered' });
    expect((await app!.inject({ method: 'GET', url: '/api/v1/presentations?device=tv' })).statusCode).toBe(400);
    expect(store.snapshot().outbox.map((o) => o.eventType)).toEqual(['DeliveryReceipt']);
    expect(await app!.get(OutboxRunner).tick()).toBeNull(); // automation이 없으면 발행하지 않습니다
  });
});
