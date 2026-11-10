// Repair shop questions and answers. Every test runs in a rolled-back transaction.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { StoredRoutes } from '../external/stored-routes';
import type { PlaceMatch } from '../external/tmap-client';
import { createDatabase } from '../index';
import type { Db, Principal } from '../runtime-types';
import { clearSubjects } from '../testing/clear-subjects';
import { expectShape } from '../testing/draft-contracts';
import { answerPlaceCheck, readPlaceChecks } from './place-checks';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = 'place-check-user-01';
const user: Principal = { userId: subject, source: 'development' };
const DAY = 86_400_000;
const now = new Date('2026-11-02T00:00:00.000Z');
const fetchedAt = '2026-11-01T23:00:00.000Z';
const shop = { latitude: 37.4, longitude: 127.1 };
const common = { subjectRef: subject, dataMode: 'test' };

const hit = (name: string, lower: string | null, latitude = shop.latitude): PlaceMatch => ({
  poiId: name, name, latitude, longitude: shop.longitude, categories: { upper: '교통편의', middle: '자동차시설', lower },
});

function fakeRoutes(places: PlaceMatch[] | 'failing') {
  const asked: string[] = [];
  const routes = {
    searchPlaces: async (keyword: string) => {
      asked.push(keyword);
      return places === 'failing' ? { status: 'unavailable', reason: 'provider_error' } : { status: 'ok', fetchedAt, places };
    },
  } as unknown as StoredRoutes;
  return { routes, asked };
}

async function addPlace(tx: Db, name: string, extra: Partial<typeof schema.place.$inferInsert> = {}) {
  const id = randomUUID();
  await tx.insert(schema.place).values({
    ...common, id, dataOrigin: 'synthetic_seed', usageScope: 'allowed', name, ...shop, placeSource: 'observed', sensitive: false,
    createdAt: new Date(now.getTime() - 30 * DAY), ...extra,
  });
  return id;
}

async function addVisit(tx: Db, placeId: string, daysAgo: number) {
  const id = randomUUID();
  const arrivedAt = new Date(now.getTime() - daysAgo * DAY);
  await tx.insert(schema.placeVisit).values({
    ...common, id, placeId, arrivedAt, departedAt: new Date(arrivedAt.getTime() + 3_600_000), timePrecision: 'exact', strength: 'observed',
    methodVersion: 'test', includesSynthetic: true, createdAt: arrivedAt,
  });
  return id;
}

describe.skipIf(!url)('place checks on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}
  async function inTransaction(run: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, [subject]);
        await run(tx);
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }

  it('asks about a visited place TMAP lists as a repair shop nearby', () => inTransaction(async (tx) => {
    const placeId = await addPlace(tx, '합성 블루핸즈');
    const visitId = await addVisit(tx, placeId, 1);
    const result = await readPlaceChecks(tx, fakeRoutes([hit('합성 블루핸즈', '지정정비센터')]).routes, user, now);
    expectShape('context-place-check', 'placeChecks', result);
    expect(result.checks).toEqual([{
      placeId, placeName: '합성 블루핸즈', visitId, arrivedAt: new Date(now.getTime() - DAY).toISOString(), question: 'is_maintenance',
      match: { provider: 'tmap', name: '합성 블루핸즈', businessCategory: '교통편의 > 자동차시설 > 지정정비센터', distanceM: 0, fetchedAt },
    }]);
  }));

  it('does not ask about another business, a far branch or when TMAP fails', () => inTransaction(async (tx) => {
    await addVisit(tx, await addPlace(tx, '합성 세차장'), 1);
    expect((await readPlaceChecks(tx, fakeRoutes([hit('세차장', '세차장')]).routes, user, now)).checks).toEqual([]);
    expect((await readPlaceChecks(tx, fakeRoutes([hit('다른 지점', '지정정비센터', 37.5)]).routes, user, now)).checks).toEqual([]);
    expect((await readPlaceChecks(tx, fakeRoutes('failing').routes, user, now)).checks).toEqual([]);
  }));

  it('leaves out old visits, sensitive and excluded places without calling TMAP', () => inTransaction(async (tx) => {
    await addVisit(tx, await addPlace(tx, '오래된 곳'), 20);
    await addVisit(tx, await addPlace(tx, '민감한 곳', { sensitive: true }), 1);
    await addVisit(tx, await addPlace(tx, '제외한 곳', { learningExcludedAt: now }), 1);
    await addVisit(tx, await addPlace(tx, '분류된 곳', { category: 'mart', categorySource: 'user' }), 1);
    const { routes, asked } = fakeRoutes([hit('x', '지정정비센터')]);
    expect((await readPlaceChecks(tx, routes, user, now)).checks).toEqual([]);
    expect(asked).toEqual([]);
  }));

  it('records yes with the item, marks the shop and stops asking', () => inTransaction(async (tx) => {
    const placeId = await addPlace(tx, '합성 블루핸즈');
    const visitId = await addVisit(tx, placeId, 1);
    const { routes } = fakeRoutes([hit('합성 블루핸즈', '지정정비센터')]);
    const result = await answerPlaceCheck(tx, user, placeId, { visitId, isMaintenance: true, itemDone: 'engine_oil' }, now);
    expectShape('context-place-check', 'placeCheckResult', result);
    expect(result.recorded).toBe(true);
    const [place] = await tx.select().from(schema.place).where(eq(schema.place.id, placeId));
    expect(place).toMatchObject({ category: 'maintenance', categorySource: 'user' });
    const declared = await tx.select().from(schema.userDeclaration).innerJoin(schema.evidence, eq(schema.evidence.id, schema.userDeclaration.evidenceId))
      .where(eq(schema.evidence.subjectRef, subject));
    expect(declared.map((d) => [d.user_declaration.declarationKey, d.user_declaration.valueText, d.evidence.dataOrigin]).sort()).toEqual([
      ['maintenance_item_done', 'engine_oil', 'user_input'], ['place_category_confirmed', 'maintenance', 'user_input'],
    ]);
    expect((await readPlaceChecks(tx, routes, user, now)).checks).toEqual([]);
  }));

  it('makes the maintenance proposal right after an engine oil answer', () => inTransaction(async (tx) => {
    const placeId = await addPlace(tx, '합성 블루핸즈');
    const visitId = await addVisit(tx, placeId, 1);
    await answerPlaceCheck(tx, user, placeId, { visitId, isMaintenance: true, itemDone: 'engine_oil' }, now);
    const proposals = await tx.select().from(schema.routineProposal)
      .where(and(eq(schema.routineProposal.subjectRef, subject), eq(schema.routineProposal.routineKind, 'maintenance')));
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ placeId, status: 'proposed' });
  }));

  it('records no and does not ask again or change the place', () => inTransaction(async (tx) => {
    const placeId = await addPlace(tx, '합성 카페');
    const visitId = await addVisit(tx, placeId, 1);
    const { routes, asked } = fakeRoutes([hit('합성 카페', '지정정비센터')]);
    await answerPlaceCheck(tx, user, placeId, { visitId, isMaintenance: false }, now);
    expect((await readPlaceChecks(tx, routes, user, now)).checks).toEqual([]);
    expect(asked).toEqual([]);
    const [place] = await tx.select().from(schema.place).where(eq(schema.place.id, placeId));
    expect(place.category).toBeNull();
  }));

  it('asks only what was done on a new visit to a known shop', () => inTransaction(async (tx) => {
    const placeId = await addPlace(tx, '합성 정비소', { category: 'maintenance', categorySource: 'user' });
    const visitId = await addVisit(tx, placeId, 1);
    const { routes, asked } = fakeRoutes([]);
    expect((await readPlaceChecks(tx, routes, user, now)).checks).toMatchObject([{ question: 'item_done', match: null, visitId }]);
    expect(asked).toEqual([]);
    await answerPlaceCheck(tx, user, placeId, { visitId, isMaintenance: true, itemDone: 'tire' }, now);
    expect((await readPlaceChecks(tx, routes, user, now)).checks).toEqual([]);
  }));

  it('keeps the first answer when the same request comes twice', () => inTransaction(async (tx) => {
    const placeId = await addPlace(tx, '합성 블루핸즈');
    const visitId = await addVisit(tx, placeId, 1);
    await answerPlaceCheck(tx, user, placeId, { visitId, isMaintenance: false }, now);
    const second = await answerPlaceCheck(tx, user, placeId, { visitId, isMaintenance: true, itemDone: 'tire' }, now);
    expect(second.recorded).toBe(false);
    const [place] = await tx.select().from(schema.place).where(eq(schema.place.id, placeId));
    expect(place.category).toBeNull();
  }));

  it('refuses a shop without an item, an item without a shop and another user\'s visit', () => inTransaction(async (tx) => {
    const placeId = await addPlace(tx, '합성 블루핸즈');
    const visitId = await addVisit(tx, placeId, 1);
    await expect(answerPlaceCheck(tx, user, placeId, { visitId, isMaintenance: true }, now)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(answerPlaceCheck(tx, user, placeId, { visitId, isMaintenance: false, itemDone: 'tire' }, now)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(answerPlaceCheck(tx, { userId: 'someone-else', source: 'development' }, placeId, { visitId, isMaintenance: false }, now))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
  }));
});
