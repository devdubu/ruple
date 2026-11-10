// Track B's registration endpoint over HTTP (draft contract automation-routines 0.2.0, POST /routines/approvals).
import type { AutomationClient, DeliveryOutcome } from './deliver-outbox';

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

export function createHttpAutomationClient(baseUrl: string, fetchFn: Fetch = fetch): AutomationClient {
  const url = new URL('/api/v1/routines/approvals', baseUrl);
  return {
    async send(event) {
      if (event.eventType !== 'routine_approval_requested') throw new Error(`track B has no endpoint for ${event.eventType} yet`);
      const response = await fetchFn(url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event.payload),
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
