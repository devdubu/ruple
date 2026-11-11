import { existsSync, readFileSync } from 'node:fs';
import { createApiClient } from '@ruple/platform-client';
import { describe, expect, it } from 'vitest';
import { decodeExecution, decodePastPage, decodeTodayList } from './decode';
import { sampleExecutions } from './sample-data';
import { createApiExecutionSource } from './sources';

// 계약 초안의 유효 예시를 그대로 해석할 수 있어야 한다. 계약이 바뀌면 여기서 먼저 깨진다.
// 초안은 feat/track-b-schema에 있다. 그 브랜치가 합쳐지기 전의 브랜치에서는 파일이 없어 건너뛴다.
const examplesFile = new URL('../../../../contracts/drafts/automation-executions/examples.json', import.meta.url);
const examples = (existsSync(examplesFile) ? JSON.parse(readFileSync(examplesFile, 'utf8')) : { valid: [] }) as {
  valid: { name: string; value: Record<string, unknown> }[];
};
const todayExample = examples.valid.find((item) => 'items' in item.value && !('nextCursor' in item.value))?.value as { items: unknown[] } | undefined;
const describeWithContract = describe.skipIf(!todayExample);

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

describeWithContract('execution contract examples', () => {
  it('decodes every valid response example of the draft contract', () => {
    let decoded = 0;
    for (const { value } of examples.valid) {
      // 명령·보고 요청 본문은 화면이 해독하는 응답이 아니다.
      if ('commandRef' in value || 'reportRef' in value) continue;
      if ('nextCursor' in value) decodePastPage(value);
      else if ('items' in value) decodeTodayList(value);
      else decodeExecution(value);
      decoded += 1;
    }
    expect(decoded).toBeGreaterThan(3);
    expect(todayExample).toBeDefined();
  });

  it('rejects an execution whose allowed flags are missing', () => {
    const [execution] = (todayExample as { items: Record<string, unknown>[] }).items;
    expect(() => decodeExecution({ ...execution, allowed: { snooze: true } })).toThrow(/cancel/);
    expect(() => decodeExecution({ ...execution, status: 'done' })).toThrow(/status/);
  });
});

describeWithContract('execution api source', () => {
  const sample = todayExample as { items: unknown[] };
  it('asks for today in the screen time zone and pages the past with the cursor', async () => {
    const { calls, client } = fakeApi((call) => ({ body: call.path.includes('view=past') ? { items: sample.items, nextCursor: null } : sample }));
    const source = createApiExecutionSource(client, 'phone');
    const today = await source.listToday();
    expect(today).toHaveLength(sample.items.length);
    expect(calls[0].path).toMatch(/^\/services\/automation\/api\/v1\/executions\?view=today&tz=[A-Za-z_%0-9]+$/);
    const page = await source.listPast('MjAyNi0xMS0wMXwx');
    expect(calls[1].path).toBe('/services/automation/api/v1/executions?view=past&cursor=MjAyNi0xMS0wMXwx');
    expect(page.nextCursor).toBeNull();
    await source.listPast();
    expect(calls[2].path).toBe('/services/automation/api/v1/executions?view=past');
  });

  it('posts each command with a fresh commandRef and returns the execution', async () => {
    const [execution] = sample.items;
    const { calls, client } = fakeApi(() => ({ body: execution }));
    const source = createApiExecutionSource(client, 'car');
    const id = (execution as { id: string }).id;
    for (const command of ['snooze', 'confirm-now', 'cancel', 'retry'] as const) await source.command(id, command);
    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['POST', `/services/automation/api/v1/executions/${id}/snooze`], ['POST', `/services/automation/api/v1/executions/${id}/confirm-now`],
      ['POST', `/services/automation/api/v1/executions/${id}/cancel`], ['POST', `/services/automation/api/v1/executions/${id}/retry`],
    ]);
    const refs = calls.map((call) => (call.body as { commandRef: string }).commandRef);
    expect(new Set(refs).size).toBe(4);
    refs.forEach((ref) => expect(ref).toMatch(/^car-[0-9a-f-]{36}$/));
  });

  it('turns an error envelope into an http error', async () => {
    const { client } = fakeApi(() => ({ status: 409, body: { error: { code: 'CONFLICT', message: 'state', requestId: 'req-1' } } }));
    await expect(createApiExecutionSource(client, 'phone').command('x', 'retry')).rejects.toMatchObject({ kind: 'http', status: 409, code: 'CONFLICT' });
  });
});

describe('execution decoder', () => {
  it('reads a reminder whose place has a track A id but no navigation poi', () => {
    const target = { placeId: '1e36f671-3abb-5efd-9eaf-380f2fb69813', poiId: null, name: '합성 세차장', address: '분당구 정자동' };
    const decoded = decodeExecution({ ...sampleExecutions[2], target, timeline: null });
    expect(decoded.target).toEqual(target);
    expect(() => decodeExecution({ ...sampleExecutions[2], target: { ...target, poiId: 7 } })).toThrow(/poiId/);
  });
});
