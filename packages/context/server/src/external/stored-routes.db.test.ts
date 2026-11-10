// Reuse, daily limits and removal of TMAP answers. Every test runs in a rolled-back transaction.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import type { Db } from '../runtime-types';
import { clearExpiredExternalCalls, createStoredRoutes } from './stored-routes';
import type { Answer, CarRoute, RouteProvider, TransitRoute, UnavailableReason } from './tmap-client';

const url = process.env.CONTEXT_DATABASE_URL;
const HOUR = 3_600_000;
const start = new Date('2026-11-03T01:00:00.000Z'); // 10:00 in Korea
const from = { latitude: 37.5665, longitude: 126.978 };
const to = { latitude: 37.4129, longitude: 127.0938 };
const car: CarRoute = { durationS: 3000, distanceM: 25_000, tollWon: 0 };
const transit: TransitRoute = { durationS: 4200, walkS: 600, transfers: 1, fareWon: 1650, modes: ['WALK', 'SUBWAY'] };

function fakeProvider(answers: { car?: Answer<CarRoute>; transit?: Answer<TransitRoute> } = {}) {
  const asked = { car: 0, transit: 0, places: 0 };
  const provider: RouteProvider = {
    carRoute: async () => { asked.car += 1; return answers.car ?? { status: 'ok', ...car }; },
    transitRoute: async () => { asked.transit += 1; return answers.transit ?? { status: 'ok', ...transit }; },
    searchPlaces: async () => {
      asked.places += 1;
      return { status: 'ok', places: [{ poiId: '1', name: '블루핸즈', latitude: 37, longitude: 127, categories: { upper: null, middle: null, lower: null } }] };
    },
  };
  return { provider, asked };
}

const moving = (at: Date) => {
  const clock = { current: at, now: () => clock.current };
  return clock;
};
const unavailable = (reason: UnavailableReason) => ({ status: 'unavailable' as const, reason });

describe.skipIf(!url)('stored TMAP answers on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}
  async function inTransaction(run: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await tx.delete(schema.externalApiCall);
        await run(tx);
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }

  it('reuses an answer until it expires, showing when TMAP gave it', () => inTransaction(async (tx) => {
    const clock = moving(start);
    const { provider, asked } = fakeProvider();
    const routes = createStoredRoutes(tx, provider, clock);
    expect(await routes.carRoute(from, to)).toEqual({ status: 'ok', fetchedAt: start.toISOString(), ...car });
    clock.current = new Date(start.getTime() + 9 * 60_000);
    expect(await routes.carRoute(from, to)).toEqual({ status: 'ok', fetchedAt: start.toISOString(), ...car });
    expect(asked.car).toBe(1);
    clock.current = new Date(start.getTime() + 11 * 60_000);
    expect(await routes.carRoute(from, to)).toMatchObject({ fetchedAt: clock.current.toISOString() });
    expect(asked.car).toBe(2);
  }));

  it('keeps future departures apart from driving now, and apart from each other', () => inTransaction(async (tx) => {
    const { provider, asked } = fakeProvider();
    const routes = createStoredRoutes(tx, provider, moving(start));
    const morning = new Date('2026-11-04T23:30:00.000Z');
    await routes.carRoute(from, to);
    await routes.carRoute(from, to, morning);
    await routes.carRoute(from, to, morning);
    await routes.carRoute(from, to, new Date(morning.getTime() + 3600_000));
    expect(asked.car).toBe(3);
  }));

  it('stores no coordinates and no search words', () => inTransaction(async (tx) => {
    const routes = createStoredRoutes(tx, fakeProvider().provider, moving(start));
    await routes.carRoute(from, to);
    await routes.searchPlaces('우리집 근처 정비소');
    const rows = await tx.select().from(schema.externalApiCall);
    const written = JSON.stringify(rows.map((r) => ({ key: r.cacheKey, operation: r.operation })));
    expect(rows).toHaveLength(2);
    expect(written).not.toContain('37.5665');
    expect(written).not.toContain('정비소');
  }));

  it('stops at the free daily limit without calling TMAP, and starts again the next Korean day', () => inTransaction(async (tx) => {
    const clock = moving(start);
    const { provider, asked } = fakeProvider();
    const routes = createStoredRoutes(tx, provider, clock);
    for (let i = 0; i < 10; i += 1) await routes.transitRoute(from, { ...to, latitude: to.latitude + i / 100 });
    expect(asked.transit).toBe(10);
    expect(await routes.transitRoute(from, { ...to, latitude: 36 })).toEqual(unavailable('quota_exceeded'));
    expect(asked.transit).toBe(10);
    // An answer already kept is still served at the limit.
    expect(await routes.transitRoute(from, to)).toMatchObject({ status: 'ok' });
    clock.current = new Date('2026-11-03T15:00:00.000Z'); // 00:00 in Korea
    expect(await routes.transitRoute(from, { ...to, latitude: 36 })).toMatchObject({ status: 'ok' });
    expect(asked.transit).toBe(11);
  }));

  it('stops for the day once TMAP itself refuses', () => inTransaction(async (tx) => {
    const { provider, asked } = fakeProvider({ transit: unavailable('quota_exceeded') });
    const routes = createStoredRoutes(tx, provider, moving(start));
    expect(await routes.transitRoute(from, to)).toEqual(unavailable('quota_exceeded'));
    expect(await routes.transitRoute(from, { ...to, latitude: 36 })).toEqual(unavailable('quota_exceeded'));
    expect(asked.transit).toBe(1);
  }));

  it('tries again soon after a failure but not after no result', () => inTransaction(async (tx) => {
    const clock = moving(start);
    const failing = fakeProvider({ car: unavailable('provider_error') });
    const empty = fakeProvider({ transit: unavailable('no_result') });
    const routes = createStoredRoutes(tx, { ...failing.provider, transitRoute: empty.provider.transitRoute }, clock);
    await routes.carRoute(from, to);
    await routes.transitRoute(from, to);
    clock.current = new Date(start.getTime() + 2 * 60_000);
    await routes.carRoute(from, to);
    await routes.transitRoute(from, to);
    expect(failing.asked.car).toBe(2);
    expect(empty.asked.transit).toBe(1);
  }));

  it('does not record anything when no key is configured', () => inTransaction(async (tx) => {
    const routes = createStoredRoutes(tx, fakeProvider({ car: unavailable('not_configured') }).provider, moving(start));
    expect(await routes.carRoute(from, to)).toEqual(unavailable('not_configured'));
    expect(await tx.select().from(schema.externalApiCall)).toEqual([]);
  }));

  it('empties every answer before 24 hours and keeps the row for the count', () => inTransaction(async (tx) => {
    const routes = createStoredRoutes(tx, fakeProvider().provider, moving(start));
    await routes.searchPlaces('블루핸즈');
    expect(await clearExpiredExternalCalls(tx, new Date(start.getTime() + 22 * HOUR))).toEqual({ emptied: 0, removed: 0 });
    expect(await clearExpiredExternalCalls(tx, new Date(start.getTime() + 23 * HOUR))).toEqual({ emptied: 1, removed: 0 });
    const [row] = await tx.select().from(schema.externalApiCall).where(eq(schema.externalApiCall.operation, 'place_search'));
    expect(row.result).toEqual({});
    expect(await clearExpiredExternalCalls(tx, new Date(start.getTime() + 49 * HOUR))).toEqual({ emptied: 0, removed: 1 });
    const [{ n }] = (await tx.execute(sql`SELECT count(*)::int AS n FROM app.external_api_call`)).rows as { n: number }[];
    expect(n).toBe(0);
  }));
});
