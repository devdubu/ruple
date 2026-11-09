import type { Clock } from '../domain/time';
import type { RoutineStore, StoredOutbox } from '../routines/types';

// outbox 발행 워커. M4가 같은 트랜잭션에서 쌓아 둔 사건(차량 작업 요청·표시 요청·취소 요청)을 interaction-api REST로 보냅니다.
// 저장과 전달은 다릅니다. 여기서 보냈다는 것은 interaction이 받았다는 뜻이지 차량이 길안내를 시작했다는 뜻이 아닙니다.
// 답이 없으면(네트워크·5xx) 다음 사이클에 같은 사건을 다시 보냅니다. 받는 쪽은 같은 사건을 두 번 받아도 한 번으로 처리합니다.

export interface OutboxRoute { method: 'POST'; path: string }

/** 사건 종류별 interaction-api 경로. 없는 종류는 소비자가 없어 보내지 않고 기록만 남깁니다(RoutineStateChanged). */
export function routeFor(eventType: string): OutboxRoute | null {
  switch (eventType) {
    case 'VehicleActionRequest': return { method: 'POST', path: '/api/v1/vehicle-actions' };
    case 'PresentationRequest': return { method: 'POST', path: '/api/v1/presentations' };
    case 'ExecutionCancelRequested': return { method: 'POST', path: '/api/v1/vehicle-actions/cancel-requests' };
    default: return null;
  }
}

/** 상대 서비스의 답. 2xx·4xx는 답한 것이고, 그 밖(네트워크·시간 초과·5xx)은 던져서 "답 없음"으로 칩니다. */
export type SendOutcome = { status: number };
export interface PeerClient {
  send(route: OutboxRoute, payload: Record<string, unknown>): Promise<SendOutcome>;
}

export interface PublishSummary { claimed: number; published: number; answered4xx: number; failed: number; noConsumer: number }

export const publishRule = { batchSize: 50, maxAttemptsBeforeWarning: 6 } as const;

export async function publishOutbox(store: RoutineStore, client: PeerClient, clock: Clock, limit: number = publishRule.batchSize): Promise<PublishSummary> {
  const summary: PublishSummary = { claimed: 0, published: 0, answered4xx: 0, failed: 0, noConsumer: 0 };
  const rows = await store.transaction((uow) => uow.claimOutbox(limit));
  for (const row of rows) {
    summary.claimed += 1;
    const route = routeFor(row.eventType);
    if (!route) {
      await store.transaction((uow) => uow.markOutboxPublished(row.id, clock.now(), 'no consumer'));
      summary.noConsumer += 1;
      continue;
    }
    let outcome: SendOutcome | null = null;
    let error: string | null = null;
    try {
      outcome = await client.send(route, envelope(row));
    } catch (e) {
      error = e instanceof Error ? e.message : 'no answer';
    }
    await store.transaction(async (uow) => {
      if (!outcome) { await uow.markOutboxFailed(row.id, error ?? 'no answer'); return; }
      // 4xx는 본문이 잘못된 것이라 다시 보내도 같습니다. 발행 끝으로 두고 이유를 남깁니다.
      await uow.markOutboxPublished(row.id, clock.now(), outcome.status >= 400 ? `http ${outcome.status}` : null);
    });
    if (!outcome) summary.failed += 1;
    else if (outcome.status >= 400) summary.answered4xx += 1;
    else summary.published += 1;
  }
  return summary;
}

/** 보내는 본문. 사건 ID를 중복 방지 키로 함께 보내 받는 쪽이 재전달을 한 번으로 처리하게 합니다. */
export function envelope(row: StoredOutbox): Record<string, unknown> {
  return { eventId: row.id, eventType: row.eventType, occurredAt: row.createdAt.toISOString(), ...row.payload };
}
