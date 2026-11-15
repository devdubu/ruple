import { existsSync, readFileSync } from 'node:fs';
import { createApiClient } from '@ruple/platform-client';
import { describe, expect, it } from 'vitest';
import { decodeExecution, decodePastPage, decodeTodayList } from './decode';
import { statusText } from './model';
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
  const clients = {
    automation: createApiClient({ baseUrl: 'http://api.test/services/automation', fetch }),
    interaction: createApiClient({ baseUrl: 'http://api.test/services/interaction', fetch }),
  };
  return { calls, clients };
}

// interaction-dispatch 초안의 예시. 차량 작업 목록과 알림 목록은 화면이 그대로 해독해야 한다.
const dispatchFile = new URL('../../../../contracts/drafts/interaction-dispatch/examples.json', import.meta.url);
const dispatch = (existsSync(dispatchFile) ? JSON.parse(readFileSync(dispatchFile, 'utf8')) : { valid: [] }) as {
  valid: { name: string; value: Record<string, unknown> }[];
};
const dispatchExample = (name: string) => dispatch.valid.find((item) => item.name === name)?.value;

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

  it('reads a run with a pending cancel request as cancel requested, and an older server without the field as not', () => {
    const example = examples.valid.find((item) => item.name === 'execution-cancel-requested')?.value as Record<string, unknown> | undefined;
    expect(example).toBeDefined();
    const execution = decodeExecution(example);
    expect(execution).toMatchObject({ status: 'accepted', cancelRequestedAt: '2026-11-02T22:28:00.000Z', allowed: { cancel: false } });
    expect(statusText(execution)).toBe('취소 요청 중');
    const older = { ...example };
    delete older.cancelRequestedAt;
    expect(statusText(decodeExecution(older))).toBe('차량 접수');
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
    const { calls, clients } = fakeApi((call) => ({ body: call.path.includes('view=past') ? { items: sample.items, nextCursor: null } : sample }));
    const source = createApiExecutionSource(clients,'phone');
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
    const { calls, clients } = fakeApi(() => ({ body: execution }));
    const source = createApiExecutionSource(clients,'car');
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
    const { clients } = fakeApi(() => ({ status: 409, body: { error: { code: 'CONFLICT', message: 'state', requestId: 'req-1' } } }));
    await expect(createApiExecutionSource(clients,'phone').command('x', 'retry')).rejects.toMatchObject({ kind: 'http', status: 409, code: 'CONFLICT' });
  });
});

// 차량 화면은 차량 앱 대역이다. interaction에서 작업을 가져가(전달됨) 접수·시작·종료를 보고하고, 실행 건은 자동화에서 다시 읽는다.
describe.skipIf(!todayExample || !dispatchExample('vehicle-action-list-sent'))('vehicle stand-in on the api source', () => {
  const [execution] = (todayExample as { items: Record<string, unknown>[] }).items;
  const list = dispatchExample('vehicle-action-list-sent') as { items: Record<string, unknown>[] };
  const actionId = list.items[0].id as string;
  const action = { ...list.items[0], executionRef: execution.id };
  const reports = (calls: Call[]) => calls.filter((call) => call.method === 'POST').map((call) => call.body as { reportRef: string; status: string; sdkEvent?: string });

  it('fetches the vehicle actions, reports accepted then in_progress on start, and rereads the execution', async () => {
    let status = 'sent';
    const { calls, clients } = fakeApi((call) => {
      if (call.path.endsWith('/vehicle-actions')) return { body: { items: [{ ...action, status }] } };
      if (call.path.endsWith('/reports')) { status = (call.body as { status: string }).status; return { status: 201, body: { ...action, status } }; }
      return { body: { ...execution, status: 'requested' } };
    });
    const source = createApiExecutionSource(clients, 'car');
    const result = await source.vehicle!.start(execution.id as string);
    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['GET', '/services/interaction/api/v1/vehicle-actions'],
      ['POST', `/services/interaction/api/v1/vehicle-actions/${actionId}/reports`],
      ['POST', `/services/interaction/api/v1/vehicle-actions/${actionId}/reports`],
      ['GET', `/services/automation/api/v1/executions/${execution.id}`],
    ]);
    expect(reports(calls).map((report) => [report.status, report.sdkEvent])).toEqual([['accepted', undefined], ['in_progress', 'route_started']]);
    expect(new Set(reports(calls).map((report) => report.reportRef)).size).toBe(2);
    // 보고는 interaction outbox를 거쳐 M4에 닿으므로 실행 건은 아직 요청 상태일 수 있다.
    expect(result.status).toBe('requested');
  });

  it('skips the accepted report when the vehicle already accepted, and reports succeeded on finish', async () => {
    const { calls, clients } = fakeApi((call) => {
      if (call.path.endsWith('/vehicle-actions')) return { body: { items: [{ ...action, status: 'accepted' }] } };
      if (call.path.endsWith('/reports')) return { status: 201, body: { ...action, status: 'in_progress' } };
      return { body: execution };
    });
    const source = createApiExecutionSource(clients, 'car');
    await source.vehicle!.start(execution.id as string);
    expect(reports(calls).map((report) => report.status)).toEqual(['in_progress']);
    await source.vehicle!.finish(execution.id as string);
    expect(reports(calls).map((report) => report.status)).toEqual(['in_progress', 'succeeded']);
  });

  it('fails with not found when the vehicle has no open action for the execution', async () => {
    const { clients } = fakeApi(() => ({ body: { items: [] } }));
    await expect(createApiExecutionSource(clients, 'car').vehicle!.start('missing')).rejects.toMatchObject({ kind: 'http', status: 404 });
  });

  it('confirms only the open actions that carry a cancel request and reports them cancelled', async () => {
    const requested = dispatchExample('vehicle-action-list-cancel-requested') as { items: Record<string, unknown>[] };
    const untouched = { ...action, id: '99999999-1111-4222-8333-444444444444', executionRef: 'other' };
    const finished = { ...requested.items[0], id: '99999999-2222-4222-8333-444444444444', executionRef: 'done', status: 'cancelled' };
    const { calls, clients } = fakeApi((call) => {
      if (call.path.endsWith('/vehicle-actions')) return { body: { items: [requested.items[0], untouched, finished] } };
      return { status: 201, body: { ...requested.items[0], status: 'cancelled' } };
    });
    const confirmed = await createApiExecutionSource(clients, 'car').vehicle!.confirmCancels();
    expect(confirmed).toEqual([{ executionRef: requested.items[0].executionRef, routineName: '회사까지 길안내' }]);
    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['GET', '/services/interaction/api/v1/vehicle-actions'],
      ['POST', `/services/interaction/api/v1/vehicle-actions/${requested.items[0].id}/reports`],
    ]);
    expect(reports(calls).map((report) => [report.status, report.sdkEvent])).toEqual([['cancelled', 'route_cancelled']]);
  });

  it('has nothing to confirm when no open action carries a cancel request', async () => {
    const { calls, clients } = fakeApi(() => ({ body: { items: [action] } }));
    expect(await createApiExecutionSource(clients, 'car').vehicle!.confirmCancels()).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});

describe.skipIf(!todayExample || !dispatchExample('presentation-list-delivered'))('alerts on the api source', () => {
  it('reads the presentations delivered to this device and keeps only the alerts still open on the execution side', async () => {
    const [execution] = (todayExample as { items: Record<string, unknown>[] }).items;
    // 전달됨(accepted)은 열린 알림, 연기된 건은 카드에서 빠진다. 길안내 건은 알림이 아니다.
    const delivered = { ...sampleExecutions[2], id: 'alert-delivered', status: 'accepted', timeline: null };
    const snoozed = { ...sampleExecutions[2], id: 'alert-snoozed', status: 'snoozed', timeline: null };
    const executions: Record<string, unknown> = { [delivered.id]: delivered, [snoozed.id]: snoozed, [execution.id as string]: execution };
    const presentations = dispatchExample('presentation-list-delivered') as { items: Record<string, unknown>[] };
    const items = [delivered.id, delivered.id, snoozed.id, execution.id].map((ref, i) => ({ ...presentations.items[0], id: `p${i}`, executionRef: ref }));
    const { calls, clients } = fakeApi((call) => (call.path.includes('/presentations') ? { body: { items } } : { body: executions[call.path.split('/').pop()!] }));
    const alerts = await createApiExecutionSource(clients, 'phone').listAlerts();
    expect(calls.map((call) => call.path)).toEqual([
      '/services/interaction/api/v1/presentations?device=phone', '/services/automation/api/v1/executions/alert-delivered',
      '/services/automation/api/v1/executions/alert-snoozed', `/services/automation/api/v1/executions/${execution.id}`,
    ]);
    expect(alerts.map((alert) => alert.id)).toEqual(['alert-delivered']);
    const { calls: carCalls, clients: carClients } = fakeApi(() => ({ body: { items: [] } }));
    expect(await createApiExecutionSource(carClients, 'car').listAlerts()).toEqual([]);
    expect(carCalls[0].path).toBe('/services/interaction/api/v1/presentations?device=car');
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
