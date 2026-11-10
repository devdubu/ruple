// Keeps TMAP answers for a short while and counts calls against the free daily limits.
// TMAP's terms forbid using an answer 24 hours after saving it, so nothing here is kept as personal history.
// Rows hold no user reference and no coordinates of the request: the lookup key is a digest.
import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { externalOperations } from '../db/values';
import type { Clock, Db } from '../runtime-types';
import type { Answer, CarRoute, PlaceMatch, Point, RouteProvider, TransitRoute, Unavailable, UnavailableReason } from './tmap-client';

type Operation = (typeof externalOperations)[number];

/** An answer from TMAP, with the time TMAP gave it. A kept answer shows its original time, not the time it was read. */
export type StoredAnswer<T> = ({ status: 'ok'; fetchedAt: string } & T) | Unavailable;

export interface StoredRoutes {
  carRoute(from: Point, to: Point, departAt?: Date): Promise<StoredAnswer<CarRoute>>;
  transitRoute(from: Point, to: Point): Promise<StoredAnswer<TransitRoute>>;
  searchPlaces(keyword: string): Promise<StoredAnswer<{ places: PlaceMatch[] }>>;
}

const PROVIDER = 'tmap';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How long an answer is reused. Traffic changes fast; transit is limited to 10 calls a day; 23 hours stays inside the terms. */
const KEEP_OK: Record<Operation, number> = {
  car_route: 10 * MINUTE, car_prediction: HOUR, transit_route: 3 * HOUR, place_search: 23 * HOUR,
};
const KEEP_NO_RESULT = HOUR;
const KEEP_FAILURE = MINUTE;

/** Free daily limits (tmapapi.tmapmobility.com/terms.html). Route prediction is assumed to share the route limit. */
const DAILY_LIMITS: { operations: Operation[]; limit: number }[] = [
  { operations: ['car_route', 'car_prediction'], limit: 1000 },
  { operations: ['transit_route'], limit: 10 },
  { operations: ['place_search'], limit: 20_000 },
];

/** Rows stay this long so the day's count is complete; by then they hold no TMAP data. */
const KEEP_COUNT_ROWS = 48 * HOUR;

const digest = (parts: string[]) => createHash('sha256').update(parts.join('|')).digest('hex');
/** About 11 metres, so small differences between reads of the same place reuse one answer. */
const spot = (point: Point) => `${point.latitude.toFixed(4)},${point.longitude.toFixed(4)}`;
/** Future departures within the same quarter of an hour share one prediction. */
const quarterHour = (at: Date) => String(Math.floor(at.getTime() / (15 * MINUTE)));

function koreaDayStart(now: Date) {
  const seoulToday = new Date(now.getTime() + 9 * HOUR).toISOString().slice(0, 10);
  return new Date(`${seoulToday}T00:00:00+09:00`);
}

function keepFor(operation: Operation, reason: UnavailableReason | null, now: Date) {
  if (reason === null) return KEEP_OK[operation];
  if (reason === 'no_result') return KEEP_NO_RESULT;
  // The limit resets at midnight, so asking again before then only spends a call.
  if (reason === 'quota_exceeded') return Math.min(koreaDayStart(now).getTime() + 24 * HOUR - now.getTime(), 23 * HOUR);
  return KEEP_FAILURE;
}

export function createStoredRoutes(db: Db, provider: RouteProvider, clock: Clock): StoredRoutes {
  const calls = schema.externalApiCall;

  async function limitReached(operation: Operation, now: Date) {
    const rule = DAILY_LIMITS.find((r) => r.operations.includes(operation));
    if (!rule) return false;
    const [row] = await db.select({
      total: sql<number>`count(*)::int`,
      refused: sql<number>`(count(*) filter (where ${calls.result}->>'reason' = 'quota_exceeded'))::int`,
    }).from(calls).where(and(eq(calls.provider, PROVIDER), inArray(calls.operation, rule.operations), gte(calls.calledAt, koreaDayStart(now))));
    return row.refused > 0 || row.total >= rule.limit;
  }

  async function ask<T extends object>(operation: Operation, parts: string[], call: () => Promise<Answer<T>>): Promise<StoredAnswer<T>> {
    const now = clock.now();
    const cacheKey = digest([operation, ...parts]);
    const [kept] = await db.select().from(calls).where(and(eq(calls.cacheKey, cacheKey), gt(calls.expiresAt, now)))
      .orderBy(desc(calls.calledAt)).limit(1);
    if (kept) {
      return kept.outcome === 'ok'
        ? { status: 'ok', fetchedAt: kept.calledAt.toISOString(), ...(kept.result as T) }
        : kept.result as Unavailable;
    }
    if (await limitReached(operation, now)) return { status: 'unavailable', reason: 'quota_exceeded' };

    const answer = await call();
    // Nothing left this server, so nothing is counted.
    if (answer.status === 'unavailable' && answer.reason === 'not_configured') return answer;
    const reason = answer.status === 'ok' ? null : answer.reason;
    const { status, ...facts } = answer;
    await db.insert(calls).values({
      id: randomUUID(), provider: PROVIDER, operation, cacheKey, outcome: status,
      result: reason === null ? facts : answer, calledAt: now, expiresAt: new Date(now.getTime() + keepFor(operation, reason, now)),
    });
    return answer.status === 'ok' ? { ...answer, fetchedAt: now.toISOString() } : answer;
  }

  return {
    carRoute(from, to, departAt) {
      const operation = departAt ? 'car_prediction' : 'car_route';
      return ask(operation, [spot(from), spot(to), departAt ? quarterHour(departAt) : ''], () => provider.carRoute(from, to, departAt));
    },
    transitRoute(from, to) {
      return ask('transit_route', [spot(from), spot(to)], () => provider.transitRoute(from, to));
    },
    searchPlaces(keyword) {
      return ask('place_search', [keyword.trim().toLowerCase()], () => provider.searchPlaces(keyword.trim()));
    },
  };
}

/** Empties TMAP answers past their time and removes rows no longer needed for the daily count. */
export async function clearExpiredExternalCalls(db: Db, now: Date) {
  const calls = schema.externalApiCall;
  const emptied = await db.update(calls).set({ result: {} })
    .where(and(eq(calls.outcome, 'ok'), lte(calls.expiresAt, now), sql`${calls.result} <> '{}'::jsonb`))
    .returning({ id: calls.id });
  const removed = await db.delete(calls).where(lt(calls.calledAt, new Date(now.getTime() - KEEP_COUNT_ROWS)))
    .returning({ id: calls.id });
  return { emptied: emptied.length, removed: removed.length };
}
