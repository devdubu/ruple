// Reads one user's routines and executions from track B's public API (automation-routines 0.2.0,
// automation-executions drafts). Only GET calls; B answers for whichever user its request identifies.
import type { AutomationExecution, AutomationRoutine, AutomationSide } from './subject-trace';

type Fetch = typeof fetch;
const TIMEOUT_MS = 10_000;
/** Past executions come 50 at a time; more than this many pages is not a development data set. */
const MAX_PAGES = 40;

export async function readAutomationSide(baseUrl: string, fetchFn: Fetch = fetch, token?: string): Promise<AutomationSide> {
  const get = async (path: string) => {
    const response = await fetchFn(new URL(path, baseUrl), {
      headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`${path.split('?')[0]} answered ${response.status}`);
    return response.json() as Promise<Record<string, unknown>>;
  };
  try {
    const routines = itemsOf(await get('/api/v1/routines')).map(routineOf);
    const executions = new Map<string, AutomationExecution>();
    for (const item of itemsOf(await get('/api/v1/executions?view=today'))) executions.set(String(item.id), executionOf(item));
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = await get(`/api/v1/executions?view=past&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      for (const item of itemsOf(body)) executions.set(String(item.id), executionOf(item));
      cursor = typeof body.nextCursor === 'string' ? body.nextCursor : null;
      if (!cursor) break;
    }
    return { reachable: true, routines, executions: [...executions.values()] };
  } catch (error) {
    return { reachable: false, reason: error instanceof Error ? error.message : 'no answer' };
  }
}

const itemsOf = (body: Record<string, unknown>) =>
  (Array.isArray(body.items) ? body.items : []) as Record<string, unknown>[];

const routineOf = (item: Record<string, unknown>): AutomationRoutine => ({
  id: String(item.id), name: String(item.name), status: String(item.status), source: String(item.source),
  version: Number(item.version), schedule: (item.schedule ?? {}) as Record<string, unknown>,
  nextRunAt: typeof item.nextRunAt === 'string' ? item.nextRunAt : null,
});

const executionOf = (item: Record<string, unknown>): AutomationExecution => ({
  id: String(item.id), routineId: String(item.routineId), routineVersion: Number(item.routineVersion),
  dueAt: String(item.dueAt), status: String(item.status), snoozeCount: Number(item.snoozeCount ?? 0),
  cancelReason: typeof item.cancelReason === 'string' ? item.cancelReason : null,
});
