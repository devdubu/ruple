import { describe, expect, it } from 'vitest';
import { MemoryRoutineStore } from '../routines/memory-store';
import { RoutineService, type Actor } from '../routines/service';
import { runEvaluationCycle } from '../scheduler/evaluate';
import { createHttpPeerClient } from './http-client';
import { envelope, publishOutbox, routeFor, type OutboxRoute, type PeerClient } from './publish';

// outbox 발행: M4가 쌓은 사건을 interaction-api 경로로 보내고 결과를 줄마다 기록합니다.
const actor: Actor = { subjectRef: 'dev-user', deviceRef: 'dev-phone', vehicleRef: 'dev-vehicle', dataMode: 'test' };
const commute = {
  commandRef: 'cmd-1', kind: 'movement' as const, source: 'manual' as const, approvedFrom: 'phone' as const, action: { type: 'navigate' as const },
  target: { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' },
  schedule: { type: 'weekly' as const, days: [1, 2, 3, 4, 5], time: '07:30', tz: 'Asia/Seoul' },
};

function fakePeer(answer: (route: OutboxRoute, payload: Record<string, unknown>) => number | Error) {
  const calls: { route: OutboxRoute; payload: Record<string, unknown> }[] = [];
  const client: PeerClient = {
    async send(route, payload) {
      calls.push({ route, payload });
      const result = answer(route, payload);
      if (result instanceof Error) throw result;
      return { status: result };
    },
  };
  return { calls, client };
}

async function storeWithRequest() {
  const store = new MemoryRoutineStore();
  let nowIso = '2026-11-03T09:00:00.000Z';
  const clock = { now: () => new Date(nowIso) };
  await new RoutineService(store, clock).create(actor, commute);
  nowIso = '2026-11-03T22:25:00.000Z'; // 07:30 KST 5분 전: due → 차량 작업 요청
  await runEvaluationCycle(store, clock, { newId: () => '11111111-2222-4333-8444-555555555555' });
  return { store, clock };
}

describe('outbox publishing', () => {
  it('routes vehicle, presentation and cancel events and leaves routine state changes for nobody', () => {
    expect(routeFor('VehicleActionRequest')).toEqual({ method: 'POST', path: '/api/v1/vehicle-actions' });
    expect(routeFor('PresentationRequest')).toEqual({ method: 'POST', path: '/api/v1/presentations' });
    expect(routeFor('ExecutionCancelRequested')).toEqual({ method: 'POST', path: '/api/v1/vehicle-actions/cancel-requests' });
    expect(routeFor('RoutineStateChanged')).toBeNull();
  });

  it('sends each claimed event once with its id as the duplicate key and marks it published', async () => {
    const { store, clock } = await storeWithRequest();
    const peer = fakePeer(() => 201);
    const summary = await publishOutbox(store, peer.client, clock);
    expect(summary).toEqual({ claimed: 2, published: 1, answered4xx: 0, failed: 0, noConsumer: 1 });
    expect(peer.calls).toHaveLength(1);
    expect(peer.calls[0].route.path).toBe('/api/v1/vehicle-actions');
    expect(peer.calls[0].payload).toMatchObject({ eventType: 'VehicleActionRequest', subjectRef: 'dev-user', vehicleRef: 'dev-vehicle', vehicleActionRef: '11111111-2222-4333-8444-555555555555', action: { type: 'navigate' } });
    expect(typeof peer.calls[0].payload.eventId).toBe('string');
    const outbox = store.snapshot().outbox;
    expect(outbox.every((o) => o.publishedAt !== null)).toBe(true);
    expect(outbox.find((o) => o.eventType === 'RoutineStateChanged')?.lastError).toBe('no consumer');
    expect(await publishOutbox(store, peer.client, clock)).toMatchObject({ claimed: 0 });
    expect(peer.calls).toHaveLength(1);
  });

  it('keeps an unanswered event for the next cycle and counts the attempt', async () => {
    const { store, clock } = await storeWithRequest();
    const failing = fakePeer(() => new Error('connect ECONNREFUSED'));
    expect(await publishOutbox(store, failing.client, clock)).toMatchObject({ failed: 1, noConsumer: 1 });
    const row = store.snapshot().outbox.find((o) => o.eventType === 'VehicleActionRequest')!;
    expect(row).toMatchObject({ publishedAt: null, attempts: 1, lastError: 'connect ECONNREFUSED' });
    const ok = fakePeer(() => 201);
    expect(await publishOutbox(store, ok.client, clock)).toMatchObject({ claimed: 1, published: 1 });
    expect(ok.calls[0].payload.eventId).toBe(row.id);
  });

  it('treats a 4xx as answered: no resend, reason kept', async () => {
    const { store, clock } = await storeWithRequest();
    const rejecting = fakePeer(() => 400);
    expect(await publishOutbox(store, rejecting.client, clock)).toMatchObject({ answered4xx: 1 });
    const row = store.snapshot().outbox.find((o) => o.eventType === 'VehicleActionRequest')!;
    expect(row.publishedAt).not.toBeNull();
    expect(row.lastError).toBe('http 400');
  });

  it('posts json over http, returns 2xx and 4xx as answers and throws on 5xx', async () => {
    const seen: { url: string; body: unknown; method?: string }[] = [];
    let status = 202;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      seen.push({ url: String(input), body: JSON.parse(String(init?.body)), method: init?.method });
      return new Response(null, { status });
    };
    const client = createHttpPeerClient({ baseUrl: 'http://interaction.test/', fetch });
    const row = { id: 'e1', aggregateKind: 'execution' as const, aggregateId: 'x', eventType: 'VehicleActionRequest', payload: { a: 1 }, createdAt: new Date('2026-11-03T22:25:00.000Z'), attempts: 0, publishedAt: null, lastError: null };
    expect(await client.send(routeFor('VehicleActionRequest')!, envelope(row))).toEqual({ status: 202 });
    expect(seen[0]).toMatchObject({ url: 'http://interaction.test/api/v1/vehicle-actions', method: 'POST', body: { eventId: 'e1', eventType: 'VehicleActionRequest', occurredAt: '2026-11-03T22:25:00.000Z', a: 1 } });
    status = 409;
    expect(await client.send(routeFor('VehicleActionRequest')!, {})).toEqual({ status: 409 });
    status = 503;
    await expect(client.send(routeFor('VehicleActionRequest')!, {})).rejects.toThrow(/503/);
  });
});
