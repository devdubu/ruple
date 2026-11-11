import { afterEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MemoryRoutineStore, RoutineService, type PeerClient } from '@ruple/automation-server';
import { createApp } from './app';
import { SchedulerRunner } from './scheduler.module';

describe('automation-worker standalone HTTP application', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => { await app?.close(); });

  it('boots without a DB, AI, or peer service and responds to an HTTP probe', async () => {
    app = await createApp({ intervalMs: 0 });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'automation-worker' });
  });

  it('has no business endpoint; the evaluation loop is its work', async () => {
    app = await createApp({ intervalMs: 0 });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const response = await app.inject({ method: 'POST', url: '/api/v1/routines' });
    expect(response.statusCode).toBe(404);
  });

  it('runs one evaluation cycle on demand against the injected store and clock', async () => {
    const store = new MemoryRoutineStore();
    let nowIso = '2026-11-03T09:00:00.000Z';
    const clock = { now: () => new Date(nowIso) };
    const summaries: unknown[] = [];
    await new RoutineService(store, clock).create({ subjectRef: 'dev-user', deviceRef: null, vehicleRef: 'dev-vehicle', dataMode: 'test' }, {
      commandRef: 'cmd-1', kind: 'movement', source: 'manual', approvedFrom: 'phone', action: { type: 'navigate' },
      target: { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' },
      schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: 'Asia/Seoul' },
    });
    app = await createApp({ store, clock, intervalMs: 0, onCycle: (summary) => summaries.push(summary) });
    await app.init();
    const runner = app.get(SchedulerRunner);
    nowIso = '2026-11-03T22:20:00.000Z';
    const [first, second] = await Promise.all([runner.tick(), runner.tick()]);
    expect(first).toBe(second); // 동시에 부르면 한 사이클만 돕니다.
    expect(first).toMatchObject({ routines: 1, due: 1, requested: 1 });
    expect(summaries).toHaveLength(1);
    expect(store.snapshot().outbox.map((o) => o.eventType)).toContain('VehicleActionRequest');
  });

  it('publishes the outbox to the interaction client after each cycle and keeps unanswered events', async () => {
    const store = new MemoryRoutineStore();
    let nowIso = '2026-11-03T09:00:00.000Z';
    const clock = { now: () => new Date(nowIso) };
    await new RoutineService(store, clock).create({ subjectRef: 'dev-user', deviceRef: null, vehicleRef: 'dev-vehicle', dataMode: 'test' }, {
      commandRef: 'cmd-1', kind: 'movement', source: 'manual', approvedFrom: 'phone', action: { type: 'navigate' },
      target: { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' },
      schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: 'Asia/Seoul' },
    });
    const sent: string[] = [];
    let answer: number | null = null;
    const interaction: PeerClient = { async send(route) { if (answer === null) throw new Error('no answer'); sent.push(route.path); return { status: answer }; } };
    const published: unknown[] = [];
    app = await createApp({ store, clock, intervalMs: 0, interaction, onPublish: (summary) => published.push(summary) });
    await app.init();
    const runner = app.get(SchedulerRunner);
    nowIso = '2026-11-03T22:20:00.000Z';
    await runner.tick();
    expect(published[0]).toMatchObject({ failed: 1, noConsumer: 1 });
    expect(sent).toEqual([]);
    answer = 201;
    await runner.tick();
    expect(published[1]).toMatchObject({ claimed: 1, published: 1 });
    expect(sent).toEqual(['/api/v1/vehicle-actions']);
    expect(store.snapshot().outbox.filter((o) => o.publishedAt === null)).toHaveLength(0);
  });
});
