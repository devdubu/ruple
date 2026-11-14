import { ApiError, createApiClient } from '@ruple/platform-client';
import { describe, expect, it } from 'vitest';
import { createApiProposalSource, createApiRoutineSource } from './sources';
import { sampleProposals, sampleRoutines } from './sample-data';
import { accumulationAskExample, accumulationProposeExample, maintenanceProposeExample } from './track-a-examples';

// 가짜 fetch로 요청 경로·본문과 응답 해석만 확인한다. 서버 쪽 검증은 apps/automation-api 시험이 맡는다.
interface Call { method: string; path: string; body?: unknown }
function fakeApi(responder: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://api.test');
    const call: Call = { method: init?.method ?? 'GET', path: url.pathname + url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const { status = 200, body } = responder(call);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { calls, client: createApiClient({ baseUrl: 'http://api.test/services/automation', fetch }) };
}

const routineBody = { ...sampleRoutines[0], nextRunAt: '2026-11-03T09:30:00.000Z' };

describe('routine api source', () => {
  it('lists routines and decodes every schedule shape', async () => {
    const interval = { ...sampleRoutines[1], id: 'r2', schedule: { type: 'interval', every: { months: 3 }, anchor: '2026-08-01', time: '10:00', tz: 'Asia/Seoul' }, action: { type: 'notify', message: '세차' } };
    const { calls, client } = fakeApi(() => ({ body: { items: [routineBody, interval] } }));
    const routines = await createApiRoutineSource(client, 'phone').list();
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/services/automation/api/v1/routines' });
    expect(routines[0]).toMatchObject({ id: 'routine-commute-pm', schedule: { type: 'weekly', days: [1, 2, 3, 4, 5] }, nextRunAt: '2026-11-03T09:30:00.000Z' });
    expect(routines[1].schedule).toEqual(interval.schedule);
    expect(routines[1].action).toEqual({ type: 'notify', message: '세차' });
  });

  it('sends create, update, toggle, delete and skip with a fresh commandRef each time', async () => {
    const { calls, client } = fakeApi((call) => ({ body: call.path.endsWith('/delete') ? { id: 'r1', status: 'deleted', deletedAt: '2026-11-03T09:00:00.000Z' } : routineBody }));
    const source = createApiRoutineSource(client, 'car');
    const draft = { name: '퇴근', place: sampleRoutines[0].target as never, days: [1, 2, 3], time: '18:30' };
    await source.create(draft);
    await source.update('r1', 3, draft);
    await source.toggle('r1', 3, false);
    await source.remove('r1', 3);
    await source.skipNext('r1');
    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['POST', '/services/automation/api/v1/routines'], ['PATCH', '/services/automation/api/v1/routines/r1'],
      ['POST', '/services/automation/api/v1/routines/r1/toggle'], ['POST', '/services/automation/api/v1/routines/r1/delete'],
      ['POST', '/services/automation/api/v1/routines/r1/skip-next'],
    ]);
    const bodies = calls.map((call) => call.body as Record<string, unknown>);
    expect(bodies[0]).toMatchObject({ kind: 'movement', name: '퇴근', source: 'manual', approvedFrom: 'car', userEdited: true, action: { type: 'navigate' } });
    expect(bodies[0].schedule).toMatchObject({ type: 'weekly', days: [1, 2, 3], time: '18:30' });
    expect(typeof (bodies[0].schedule as { tz: string }).tz).toBe('string');
    expect(bodies[1]).toMatchObject({ seenVersion: 3, name: '퇴근' });
    expect(bodies[2]).toEqual({ commandRef: bodies[2].commandRef, seenVersion: 3, active: false });
    expect(bodies[3]).toEqual({ commandRef: bodies[3].commandRef, seenVersion: 3 });
    const refs = bodies.map((body) => body.commandRef as string);
    expect(new Set(refs).size).toBe(5);
    refs.forEach((ref) => expect(ref).toMatch(/^car-[0-9a-f-]{36}$/));
  });

  it('turns an unexpected shape into an invalid-response error', async () => {
    const { client } = fakeApi(() => ({ body: { items: [{ ...routineBody, status: 'paused' }] } }));
    await expect(createApiRoutineSource(client, 'phone').list()).rejects.toMatchObject({ kind: 'invalid-response' } satisfies Partial<ApiError>);
  });

  it('surfaces a conflict as an http error with the shared message', async () => {
    const { client } = fakeApi(() => ({ status: 409, body: { error: { code: 'CONFLICT', message: 'version', requestId: 'req-1' } } }));
    await expect(createApiRoutineSource(client, 'phone').toggle('r1', 1, true)).rejects.toMatchObject({ kind: 'http', status: 409, code: 'CONFLICT' });
  });
});

describe('proposal api source', () => {
  it('lists proposals from the context service and responds with a uuid commandId', async () => {
    const result = {
      responseId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', proposalId: sampleProposals[0].proposalId, version: 1, response: 'approved_modified',
      modification: { departureLocalTime: '08:00' }, respondedAt: '2026-11-02T00:10:00.000Z', proposalStatus: 'proposed',
      approval: { state: 'pending', updatedAt: '2026-11-02T00:10:00.000Z' },
    };
    const { calls, client } = fakeApi((call) => ({ body: call.method === 'GET' ? { proposals: sampleProposals } : result }));
    const source = createApiProposalSource(client);
    const proposals = await source.list();
    expect(proposals[0].place).toEqual({ placeId: '4a04cf72-c86c-5d9c-af7b-9f574659fead', name: '회사', registeredCategory: 'OFFICE' });
    const response = await source.respond(proposals[0], 'approved_modified', { departureLocalTime: '08:00' });
    expect(calls[1]).toMatchObject({ method: 'POST', path: `/services/automation/api/v1/context/proposals/${proposals[0].proposalId}/responses` });
    expect(calls[1].body).toMatchObject({ version: 1, response: 'approved_modified', modification: { departureLocalTime: '08:00' } });
    expect((calls[1].body as { commandId: string }).commandId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(response.approval).toEqual({ state: 'pending', updatedAt: '2026-11-02T00:10:00.000Z' });
    await source.respond(proposals[0], 'rejected');
    expect(calls[2].body).not.toHaveProperty('modification');
  });

  it('reads accumulation and maintenance proposals with only their common fields and allows a place-less proposal', async () => {
    const proposals = [...sampleProposals, accumulationProposeExample, accumulationAskExample, { ...maintenanceProposeExample, place: null }];
    const { client } = fakeApi(() => ({ body: { proposals } }));
    const list = await createApiProposalSource(client).list();
    expect(list.map((p) => [p.routineKind, p.mode])).toEqual([['commute', 'timed'], ['accumulation', 'propose'], ['accumulation', 'ask'], ['maintenance', 'propose']]);
    expect(list[1]).not.toHaveProperty('condition');
    expect(list[1].place).toEqual({ placeId: '1e36f671-3abb-5efd-9eaf-380f2fb69813', name: '합성 세차장', registeredCategory: null });
    expect(list[3].place).toBeNull();
    expect(list[3].explanation.text).toMatch(/엔진오일/);
  });

  it('keeps the list when track A mixes in an adjustment card and ignores what it proposes to change', async () => {
    // 조정 카드는 같은 종류의 제안에 adjustment 칸이 더 붙은 모양. 한 장이라도 거부하면 탭 전체가 비어 보인다.
    const adjustment = { reason: 'drift', baseProposalId: sampleProposals[0].proposalId, from: { departure: '08:05', intervalDays: null }, observed: { departure: '08:40', intervalDays: null } };
    const proposals = [{ ...sampleProposals[0], mode: 'adjust', adjustment }, { ...accumulationProposeExample, mode: 'adjust', adjustment }];
    const { client } = fakeApi(() => ({ body: { proposals } }));
    const list = await createApiProposalSource(client).list();
    expect(list.map((p) => [p.routineKind, p.mode])).toEqual([['commute', 'adjust'], ['accumulation', 'adjust']]);
    expect(list[0]).not.toHaveProperty('adjustment');
  });

  it('rejects a proposal kind outside the contract and a commute proposal without a place', async () => {
    const unknownKind = fakeApi(() => ({ body: { proposals: [{ ...accumulationProposeExample, routineKind: 'fuel' }] } }));
    await expect(createApiProposalSource(unknownKind.client).list()).rejects.toMatchObject({ kind: 'invalid-response' });
    const noPlace = fakeApi(() => ({ body: { proposals: [{ ...sampleProposals[0], place: null }] } }));
    await expect(createApiProposalSource(noPlace.client).list()).rejects.toMatchObject({ kind: 'invalid-response' });
  });

  it('reads a reminder routine whose place has a track A id but no navigation poi', async () => {
    const reminder = {
      ...routineBody, id: '2f0c6a4e-8d0b-4c1e-9f5a-6b7c8d9e0f11', name: '합성 세차장 알림', action: { type: 'notify' },
      target: { placeId: '1e36f671-3abb-5efd-9eaf-380f2fb69813', poiId: null, name: '합성 세차장', address: '분당구 정자동', latitude: 37.367, longitude: 127.108 },
      schedule: { type: 'interval', every: { days: 35 }, anchor: '2026-08-01', time: '14:10', tz: 'Asia/Seoul' },
    };
    const { client } = fakeApi(() => ({ body: { items: [reminder] } }));
    const [routine] = await createApiRoutineSource(client, 'phone').list();
    expect(routine.target).toEqual(reminder.target);
  });
});
