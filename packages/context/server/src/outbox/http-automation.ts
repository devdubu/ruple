// Track B's endpoints over HTTP (draft contract automation-routines 0.2.0).
import type { AutomationClient, DeliveryOutcome } from './deliver-outbox';
import type { OutboxEventType } from './events';

const ENDPOINTS: Record<OutboxEventType, string> = {
  routine_approval_requested: '/api/v1/routines/approvals',
  baseline_updated: '/api/v1/routines/baselines',
};

const TIMEOUT_MS = 10_000;

type Fetch = typeof fetch;

/** The body says what happened; a 2xx without routine IDs is recorded as unknown by the outbox worker. */
async function succeeded(response: Response): Promise<DeliveryOutcome> {
  const body = await response.json().catch(() => null) as { routineRef?: unknown; routineVersion?: unknown } | null;
  return {
    outcome: 'succeeded',
    ...(typeof body?.routineRef === 'string' ? { routineRef: body.routineRef } : {}),
    ...(typeof body?.routineVersion === 'number' ? { routineVersion: String(body.routineVersion) } : {}),
  };
}

/** Only the status and error code are kept: track B's message may repeat values from the request. */
async function reasonOf(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: { code?: unknown } } | null;
  return typeof body?.error?.code === 'string' ? `${response.status} ${body.error.code}` : String(response.status);
}

/** `serviceToken` is how this service identifies itself to track B once that is decided; it is never logged. */
export function createHttpAutomationClient(baseUrl: string, fetchFn: Fetch = fetch, serviceToken?: string): AutomationClient {
  // Built now, so a wrong address stops the server at startup instead of failing on every delivery.
  const urls = Object.fromEntries(Object.entries(ENDPOINTS).map(([type, path]) => [type, new URL(path, baseUrl)])) as Record<OutboxEventType, URL>;
  return {
    async send(event) {
      const response = await fetchFn(urls[event.eventType], {
        method: 'POST', headers: { 'content-type': 'application/json', ...(serviceToken ? { authorization: `Bearer ${serviceToken}` } : {}) },
        body: JSON.stringify(event.payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return succeeded(response);
      if (response.status === 409) return { outcome: 'conflict', reason: await reasonOf(response) };
      if (response.status === 400) return { outcome: 'failed', reason: await reasonOf(response) };
      // Sign-in, routing and overload problems say nothing about this request, so it is sent again later.
      throw new Error(`track B answered ${response.status}`);
    },
  };
}
