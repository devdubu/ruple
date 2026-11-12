import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MemoryRoutineStore, runEvaluationCycle } from '@ruple/automation-server';
import { createApp } from './app';

const development = { ...process.env, AUTH_MODE: 'development', DEV_USER_ID: 'dev-user', DEV_DEVICE_ID: 'dev-phone', DEV_VEHICLE_ID: 'dev-vehicle' };
const commute = (commandRef: string) => ({
  commandRef, kind: 'movement', source: 'manual', approvedFrom: 'phone', action: { type: 'navigate' },
  target: { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2', category: 'OFFICE' },
  schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: 'Asia/Seoul' },
});

describe('automation-api standalone HTTP application', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => { await app?.close(); });

  async function boot(options: Parameters<typeof createApp>[0] = {}) {
    app = await createApp(options);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  }

  it('boots without a DB, AI, or peer service and responds to an HTTP probe', async () => {
    await boot();
    const response = await app!.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'automation-api' });
  });

  it('denies business endpoints under the default deny auth mode', async () => {
    await boot({ env: { ...process.env, AUTH_MODE: 'deny' } });
    const response = await app!.inject({ method: 'POST', url: '/api/v1/routines', payload: commute('cmd-1') });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('creates, lists, updates, skips and deletes routines for the development identity', async () => {
    const store = new MemoryRoutineStore();
    await boot({ env: development, store, clock: { now: () => new Date('2026-11-03T09:00:00.000Z') } });
    const created = await app!.inject({ method: 'POST', url: '/api/v1/routines', payload: commute('cmd-1') });
    expect(created.statusCode).toBe(201);
    const routine = created.json();
    expect(routine).toMatchObject({ name: '회사까지 길안내', version: 1, status: 'active', nextRunAt: '2026-11-03T22:30:00.000Z' });
    expect(store.snapshot().routines[0]).toMatchObject({ subjectRef: 'dev-user', vehicleRef: 'dev-vehicle', dataMode: 'test' });

    const replay = await app!.inject({ method: 'POST', url: '/api/v1/routines', payload: commute('cmd-1') });
    expect(replay.statusCode).toBe(201);
    expect(replay.json()).toEqual(routine);

    const list = await app!.inject({ method: 'GET', url: '/api/v1/routines' });
    expect(list.json().items).toHaveLength(1);

    const stale = await app!.inject({ method: 'PATCH', url: `/api/v1/routines/${routine.id}`, payload: { commandRef: 'cmd-2', seenVersion: 9, name: '출근' } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('CONFLICT');

    const renamed = await app!.inject({ method: 'PATCH', url: `/api/v1/routines/${routine.id}`, payload: { commandRef: 'cmd-3', seenVersion: 1, name: '출근' } });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe('출근');

    const skipped = await app!.inject({ method: 'POST', url: `/api/v1/routines/${routine.id}/skip-next`, payload: { commandRef: 'cmd-4' } });
    expect(skipped.json().nextRunAt).toBe('2026-11-04T22:30:00.000Z');

    const off = await app!.inject({ method: 'POST', url: `/api/v1/routines/${routine.id}/toggle`, payload: { commandRef: 'cmd-5', seenVersion: 1, active: false } });
    expect(off.json()).toMatchObject({ status: 'inactive', nextRunAt: null });

    const deleted = await app!.inject({ method: 'POST', url: `/api/v1/routines/${routine.id}/delete`, payload: { commandRef: 'cmd-6', seenVersion: 1 } });
    expect(deleted.json()).toMatchObject({ id: routine.id, status: 'deleted' });
    const missing = await app!.inject({ method: 'GET', url: `/api/v1/routines/${routine.id}` });
    expect(missing.statusCode).toBe(404);
  });

  it('normalizes validation failures to 400 without echoing the input', async () => {
    await boot({ env: development });
    const unknownField = await app!.inject({ method: 'POST', url: '/api/v1/routines', payload: { ...commute('cmd-1'), extra: true } });
    expect(unknownField.statusCode).toBe(400);
    expect(unknownField.json()).toEqual({ error: { code: 'INVALID_REQUEST', message: 'Request validation failed.', requestId: unknownField.headers['x-request-id'] } });
    const badSchedule = await app!.inject({ method: 'POST', url: '/api/v1/routines', payload: { ...commute('cmd-2'), schedule: { type: 'weekly', days: [0], time: '07:30', tz: 'Asia/Seoul' } } });
    expect(badSchedule.statusCode).toBe(400);
    const badId = await app!.inject({ method: 'GET', url: '/api/v1/routines/not-a-uuid' });
    expect(badId.statusCode).toBe(400);
  });
});

describe('automation-api track A approvals', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => { await app?.close(); });
  const approval = () => JSON.parse(readFileSync(new URL('../../../contracts/drafts/automation-routines/examples.json', import.meta.url), 'utf8'))
    .valid.find((e: { name: string }) => e.name === 'approve-commute-request').value as Record<string, unknown>;

  it('registers an approved proposal for the user named in the body under the development identity and replays retries', async () => {
    const store = new MemoryRoutineStore();
    app = await createApp({ env: development, store, clock: { now: () => new Date('2026-11-09T09:00:00.000Z') } });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const first = await app.inject({ method: 'POST', url: '/api/v1/routines/approvals', payload: approval() });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ outcome: 'succeeded', routineVersion: 1, routine: { source: 'proposal', nextRunAt: '2026-11-09T23:05:00.000Z' } });
    expect(store.snapshot().routines[0]).toMatchObject({ id: first.json().routineRef, subjectRef: 'synthetic-user-01', dataMode: 'test' });

    const retry = await app.inject({ method: 'POST', url: '/api/v1/routines/approvals', payload: approval() });
    expect(retry.statusCode).toBe(201);
    expect(retry.json()).toEqual(first.json());

    const reapproved = await app.inject({ method: 'POST', url: '/api/v1/routines/approvals', payload: { ...approval(), commandRef: 'approval:11111111-2222-4333-8444-555555555555' } });
    expect(reapproved.statusCode).toBe(409);
    expect(reapproved.json().error.code).toBe('CONFLICT');

    const detail = { ...approval(), condition: { ...(approval().condition as object), dailyKm: 39.6 } };
    expect((await app.inject({ method: 'POST', url: '/api/v1/routines/approvals', payload: detail })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/routines/approvals', payload: { ...approval(), dataMode: 'real' } })).statusCode).toBe(400);
    const examples = JSON.parse(readFileSync(new URL('../../../contracts/drafts/automation-routines/examples.json', import.meta.url), 'utf8')).valid as { name: string; value: Record<string, unknown> }[];
    const carwash = await app.inject({ method: 'POST', url: '/api/v1/routines/approvals', payload: examples.find((e) => e.name === 'approve-accumulation-request')!.value });
    expect(carwash.statusCode).toBe(201);
    const baseline = { ...examples.find((e) => e.name === 'baseline-visit-event')!.value, routineRef: carwash.json().routineRef };
    const applied = await app.inject({ method: 'POST', url: '/api/v1/routines/baselines', payload: baseline });
    expect(applied.statusCode).toBe(200);
    expect(applied.json()).toMatchObject({ outcome: 'applied', routineVersion: 2, routine: { nextRunAt: '2026-12-19T02:00:00.000Z' } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/routines/baselines', payload: { ...baseline, commandRef: 'baseline:tire:1', item: 'tire' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/routines/baselines', payload: { ...baseline, commandRef: 'baseline:x:y', placeId: '7bde3b94-654a-5239-8419-c6d11226560c' } })).statusCode).toBe(409);
    // 개발 신원(dev-user)의 목록에는 보이지 않습니다. 소유자는 본문의 사용자입니다.
    expect((await app.inject({ method: 'GET', url: '/api/v1/routines' })).json().items).toEqual([]);
  });
});

describe('automation-api executions', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => { await app?.close(); });

  it('lists today, snoozes, cancels and pages past runs with the same error mapping as routines', async () => {
    const store = new MemoryRoutineStore();
    let nowIso = '2026-11-03T09:00:00.000Z';
    app = await createApp({ env: development, store, clock: { now: () => new Date(nowIso) } });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    await app.inject({ method: 'POST', url: '/api/v1/routines', payload: commute('cmd-1') });
    const today = await app.inject({ method: 'GET', url: '/api/v1/executions?view=today&tz=Asia/Seoul' });
    expect(today.statusCode).toBe(200);
    expect(today.json().items).toEqual([]); // 내일 07:30 건은 오늘이 아닙니다

    nowIso = '2026-11-03T22:00:00.000Z';
    const tomorrow = await app.inject({ method: 'GET', url: '/api/v1/executions' });
    expect(tomorrow.json().items).toHaveLength(1);
    const execution = tomorrow.json().items[0];
    expect(execution).toMatchObject({ status: 'planned', routineName: '회사까지 길안내', allowed: { snooze: true, cancel: true, retry: false, confirmNow: true } });

    const snoozed = await app.inject({ method: 'POST', url: `/api/v1/executions/${execution.id}/snooze`, payload: { commandRef: 'cmd-s1' } });
    expect(snoozed.statusCode).toBe(200);
    expect(snoozed.json()).toMatchObject({ status: 'snoozed', snoozeCount: 1 });
    const replay = await app.inject({ method: 'POST', url: `/api/v1/executions/${execution.id}/snooze`, payload: { commandRef: 'cmd-s1' } });
    expect(replay.json()).toEqual(snoozed.json());
    const again = await app.inject({ method: 'POST', url: `/api/v1/executions/${execution.id}/snooze`, payload: { commandRef: 'cmd-s2' } });
    expect(again.statusCode).toBe(409);

    const cancelled = await app.inject({ method: 'POST', url: `/api/v1/executions/${execution.id}/cancel`, payload: { commandRef: 'cmd-k1' } });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe('cancelled');

    const past = await app.inject({ method: 'GET', url: '/api/v1/executions?view=past&limit=5' });
    expect(past.statusCode).toBe(200);
    expect(past.json()).toEqual({ items: [], nextCursor: null });

    // interaction의 보고: 다음 날 07:30 건을 차량에 요청한 뒤 접수·시작 보고가 들어옵니다.
    await app.inject({ method: 'POST', url: '/api/v1/routines', payload: { ...commute('cmd-2'), target: { ...commute('cmd-2').target, poiId: 'TEST-POI-0003', name: '헬스장' } } });
    nowIso = '2026-11-03T22:25:00.000Z';
    await runEvaluationCycle(store, { now: () => new Date(nowIso) });
    const requested = store.snapshot().executions.find((e) => e.status === 'requested')!;
    const report = (payload: Record<string, unknown>) => app!.inject({ method: 'POST', url: `/api/v1/executions/${requested.id}/reports`, payload: { subjectRef: 'dev-user', kind: 'vehicle_report', ...payload } });
    const accepted = await report({ reportRef: 'report-1', status: 'accepted', reportedAt: '2026-11-03T22:25:02.000Z' });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({ status: 'accepted', timeline: expect.arrayContaining([{ status: 'accepted', at: '2026-11-03T22:25:02.000Z', source: 'vehicle_report' }]) });
    expect((await report({ reportRef: 'report-1', status: 'accepted' })).json().status).toBe('accepted');
    // 차량이 가져간 뒤의 취소는 202. 상태는 그대로이고 취소 요청 시각만 남으며, 취소 버튼은 꺼집니다.
    const cancelRequested = await app.inject({ method: 'POST', url: `/api/v1/executions/${requested.id}/cancel`, payload: { commandRef: 'cmd-k2' } });
    expect(cancelRequested.statusCode).toBe(202);
    expect(cancelRequested.json()).toMatchObject({ status: 'accepted', cancelRequestedAt: nowIso, allowed: { cancel: false } });
    expect((await app.inject({ method: 'POST', url: `/api/v1/executions/${requested.id}/cancel`, payload: { commandRef: 'cmd-k3' } })).statusCode).toBe(409);
    expect((await report({ reportRef: 'report-2', status: 'succeeded' })).statusCode).toBe(409);
    expect((await report({ reportRef: 'report-3', status: 'delivered' })).statusCode).toBe(400);
    expect((await report({ reportRef: 'report-4', kind: 'delivery_receipt', status: 'delivered' })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/api/v1/executions/${requested.id}/reports`, payload: { subjectRef: 'someone-else', reportRef: 'report-5', kind: 'vehicle_report', status: 'in_progress' } })).statusCode).toBe(404);

    expect((await app.inject({ method: 'GET', url: '/api/v1/executions?view=nope' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/executions?view=today&limit=5' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/executions?view=past&cursor=bad' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/executions/00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/v1/executions/${execution.id}/retry`, payload: { commandRef: 'cmd-r1', extra: 1 } })).statusCode).toBe(400);
  });
});
