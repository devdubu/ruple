import type { Clock, InteractionStore, StoredOutbox } from './types';

// interaction의 outbox 발행: 차량 보고(VehicleActionReport)와 전달 결과(DeliveryReceipt)를 automation-api의 실행 건 보고 끝점으로 보냅니다.
// 🚧 automation-server의 발행기와 같은 규칙(답 없음은 재시도, 4xx는 답한 것). 공통으로 올릴지 진민과 상의.

export interface OutboxRoute { method: 'POST'; path: string }
export interface PeerClient { send(route: OutboxRoute, payload: Record<string, unknown>): Promise<{ status: number }> }
export interface PublishSummary { claimed: number; published: number; answered4xx: number; failed: number; noConsumer: number }

export function routeFor(row: StoredOutbox): OutboxRoute | null {
  if (row.eventType !== 'VehicleActionReport' && row.eventType !== 'DeliveryReceipt') return null;
  const executionRef = row.payload.executionRef;
  if (typeof executionRef !== 'string') return null;
  return { method: 'POST', path: `/api/v1/executions/${encodeURIComponent(executionRef)}/reports` };
}

/** M4의 executionReport 본문. */
export function reportBody(row: StoredOutbox): Record<string, unknown> {
  const p = row.payload;
  return {
    reportRef: p.reportRef, subjectRef: p.subjectRef, kind: row.eventType === 'VehicleActionReport' ? 'vehicle_report' : 'delivery_receipt', status: p.status,
    ...(typeof p.reportedAt === 'string' ? { reportedAt: p.reportedAt } : {}), ...(typeof p.detail === 'string' ? { detail: p.detail } : {}),
  };
}

export async function publishOutbox(store: InteractionStore, client: PeerClient, clock: Clock, limit = 50): Promise<PublishSummary> {
  const summary: PublishSummary = { claimed: 0, published: 0, answered4xx: 0, failed: 0, noConsumer: 0 };
  const rows = await store.transaction((uow) => uow.claimOutbox(limit));
  for (const row of rows) {
    summary.claimed += 1;
    const route = routeFor(row);
    if (!route) {
      await store.transaction((uow) => uow.markOutboxPublished(row.id, clock.now(), 'no consumer'));
      summary.noConsumer += 1;
      continue;
    }
    let status: number | null = null;
    let error: string | null = null;
    try { status = (await client.send(route, reportBody(row))).status; } catch (e) { error = e instanceof Error ? e.message : 'no answer'; }
    await store.transaction(async (uow) => {
      if (status === null) { await uow.markOutboxFailed(row.id, error ?? 'no answer'); return; }
      await uow.markOutboxPublished(row.id, clock.now(), status >= 400 ? `http ${status}` : null);
    });
    if (status === null) summary.failed += 1; else if (status >= 400) summary.answered4xx += 1; else summary.published += 1;
  }
  return summary;
}

export function createHttpPeerClient(options: { baseUrl: string; fetch?: typeof globalThis.fetch; timeoutMs?: number }): PeerClient {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const base = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 5000;
  return {
    async send(route, payload) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${base}${route.path}`, {
          method: route.method, body: JSON.stringify(payload), signal: controller.signal, headers: { 'content-type': 'application/json', accept: 'application/json' },
        });
        if (response.status >= 500) throw new Error(`peer answered ${response.status}`);
        return { status: response.status };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
