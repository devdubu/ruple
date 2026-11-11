import type { OutboxRoute, PeerClient, SendOutcome } from './publish';

// 상대 서비스(interaction-api·context-api)로 보내는 HTTP 클라이언트. 🚧 서버 사이 신원은 공통 결정 대기라 지금은 헤더 없이 보냅니다(개발 모드에서만 동작).
// 2xx·4xx는 답으로 돌려주고, 연결 실패·시간 초과·5xx는 던져서 발행 워커가 다시 보내게 합니다.

export interface HttpPeerClientOptions {
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

export function createHttpPeerClient(options: HttpPeerClientOptions): PeerClient {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const base = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 5000;
  return {
    async send(route: OutboxRoute, payload: Record<string, unknown>): Promise<SendOutcome> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${base}${route.path}`, {
          method: route.method, body: JSON.stringify(payload), signal: controller.signal,
          headers: { 'content-type': 'application/json', accept: 'application/json', ...options.headers },
        });
        if (response.status >= 500) throw new Error(`peer answered ${response.status}`);
        return { status: response.status };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
