import type { Clock } from '../domain/time';
import type { RoutineStore, StoredOutbox } from '../routines/types';
import { ROUTINE_REACTION_EVENT } from './reactions';

// outbox 발행 워커. M4가 같은 트랜잭션에서 쌓아 둔 사건을 상대 서비스 REST로 보냅니다.
//  - interaction-api: 차량 작업 요청·표시 요청·취소 요청
//  - context-api(트랙 A): 제안에서 나온 루틴의 반응(삭제·끔·건너뜀·성공 등)
// 저장과 전달은 다릅니다. 여기서 보냈다는 것은 상대가 받았다는 뜻이지 차량이 길안내를 시작했다는 뜻이 아닙니다.
// 답이 없으면(네트워크·5xx) 다음 사이클에 같은 사건을 다시 보냅니다. 받는 쪽은 같은 사건을 두 번 받아도 한 번으로 처리합니다.

export type Peer = 'interaction' | 'context';
export interface OutboxRoute { peer: Peer; method: 'POST'; path: string }

/** 사건 종류별 받는 서비스와 경로. 없는 종류는 소비자가 없어 보내지 않고 기록만 남깁니다(RoutineStateChanged). */
export function routeFor(eventType: string): OutboxRoute | null {
  switch (eventType) {
    case 'VehicleActionRequest': return { peer: 'interaction', method: 'POST', path: '/api/v1/vehicle-actions' };
    case 'PresentationRequest': return { peer: 'interaction', method: 'POST', path: '/api/v1/presentations' };
    case 'ExecutionCancelRequested': return { peer: 'interaction', method: 'POST', path: '/api/v1/vehicle-actions/cancel-requests' };
    case ROUTINE_REACTION_EVENT: return { peer: 'context', method: 'POST', path: '/api/v1/context/routine-reactions' };
    default: return null;
  }
}

/** 상대 서비스의 답. 2xx·4xx는 답한 것이고, 그 밖(네트워크·시간 초과·5xx)은 던져서 "답 없음"으로 칩니다. */
export type SendOutcome = { status: number };
export interface PeerClient {
  send(route: OutboxRoute, payload: Record<string, unknown>): Promise<SendOutcome>;
}
/** 받는 서비스별 클라이언트. 없는 서비스로 갈 사건은 소비자 없음으로 기록하고 보내지 않습니다. */
export type PeerClients = Partial<Record<Peer, PeerClient>>;

export interface PublishSummary { claimed: number; published: number; answered4xx: number; failed: number; noConsumer: number }

export const publishRule = { batchSize: 50, maxAttemptsBeforeWarning: 6 } as const;

export async function publishOutbox(store: RoutineStore, peers: PeerClients, clock: Clock, limit: number = publishRule.batchSize): Promise<PublishSummary> {
  const summary: PublishSummary = { claimed: 0, published: 0, answered4xx: 0, failed: 0, noConsumer: 0 };
  const rows = await store.transaction((uow) => uow.claimOutbox(limit));
  for (const row of rows) {
    summary.claimed += 1;
    const route = routeFor(row.eventType);
    const client = route ? peers[route.peer] : undefined;
    if (!route || !client) {
      await store.transaction((uow) => uow.markOutboxPublished(row.id, clock.now(), route ? `no consumer: ${route.peer}` : 'no consumer'));
      summary.noConsumer += 1;
      continue;
    }
    let outcome: SendOutcome | null = null;
    let error: string | null = null;
    try {
      outcome = await client.send(route, bodyFor(row, route));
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

/** 트랙 A 반응 본문(context-routine-reaction 0.1 초안의 reactionRequest). 그 계약은 모르는 필드를 거부하므로 정해진 필드만 보냅니다. */
export function reactionBody(row: StoredOutbox): Record<string, unknown> {
  const { routineId, routineVersion, reaction, occurredAt } = row.payload;
  return { eventId: row.id, routineId, routineVersion, reaction, occurredAt };
}

export function bodyFor(row: StoredOutbox, route: OutboxRoute): Record<string, unknown> {
  return route.peer === 'context' ? reactionBody(row) : envelope(row);
}
