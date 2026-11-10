// Facts about one place and the places a user can pick. Every test runs in a rolled-back transaction.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase, createPlaceService } from '../index';
import type { Db, Principal } from '../runtime-types';
import { carWashScenario } from '../synthetic/core-scenarios';
import { clearSubjects } from '../testing/clear-subjects';
import { coreJudgedAt, prepareCoreFlow } from '../testing/core-flow';
import { expectShape } from '../testing/draft-contracts';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = 'facts-user-01';
const user: Principal = { userId: subject, source: 'development' };
const DAY = 86_400_000;
const now = new Date('2026-11-02T00:00:00.000Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);
const clock = (at: Date = now) => ({ now: () => at });

const common = { subjectRef: subject, dataMode: 'test', dataOrigin: 'synthetic_seed', usageScope: 'allowed' };

async function addPlace(tx: Db, name: string, extra: Partial<typeof schema.place.$inferInsert> = {}) {
  const id = randomUUID();
  await tx.insert(schema.place).values({
    ...common, id, name, address: `${name} 주소`, latitude: 37.5, longitude: 127, poiId: `poi-${id}`, poiProvider: 'synthetic',
    placeSource: 'registered', sensitive: false, createdAt: daysAgo(30), ...extra,
  });
  return id;
}

type Item = { category: 'HOME' | 'OFFICE' | 'EV_CHARGING_STATION' | 'DEFAULT' | null; placeId: string | null };

async function addList(tx: Db, kind: 'bookmark_list' | 'recent_destination_list', receivedAt: Date, items: Item[], status = 'present') {
  const id = randomUUID();
  await tx.insert(schema.evidence).values({
    ...common, id, kind, source: 'navihelper', basis: kind === 'bookmark_list' ? 'registered' : 'intended', status, receivedAt,
  });
  if (items.length) {
    await tx.insert(schema.placeListItem).values(items.map((item, position) => ({
      evidenceId: id, position, category: item.category, hasContent: item.placeId !== null, placeId: item.placeId,
    })));
  }
  return id;
}

describe.skipIf(!url)('place facts on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}
  async function inRolledBack(work: (tx: Db) => Promise<void>) {
    try { await resource.db.transaction(async (tx) => { await clearSubjects(tx, [subject]); await work(tx); throw new RolledBack(); }); }
    catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }

  it('answers with the registration and the last judged visit', () => inRolledBack(async (tx) => {
    await prepareCoreFlow(tx);
    const [visit] = await tx.select().from(schema.placeVisit).where(eq(schema.placeVisit.subjectRef, carWashScenario.subjectRef));
    const context = await createPlaceService(tx, clock(coreJudgedAt)).evidenceContext(carWashScenario.subjectRef, visit.placeId);
    expectShape('context-evidence-context', 'evidenceContext', context);
    expect(context.facts.lastVisit.status).toBe('present');
    expect(context.facts.lastVisit.evidenceRefs.length).toBeGreaterThan(0);
    expect(context.facts.lastVisit.value?.arrivedAt).toBeDefined();
  }));

  it('separates on the list, off the list, old list and never received', () => inRolledBack(async (tx) => {
    const service = createPlaceService(tx, clock());
    const office = await addPlace(tx, '회사');
    const other = await addPlace(tx, '다른 곳');

    let context = await service.evidenceContext(subject, office);
    expectShape('context-evidence-context', 'evidenceContext', context);
    expect(context.facts.registration).toMatchObject({ status: 'fetch_failed', receivedAt: null, evidenceRefs: [], value: null });
    expect(context.facts.lastVisit).toMatchObject({ status: 'confirmed_absent', value: null });

    const list = await addList(tx, 'bookmark_list', daysAgo(1), [{ category: 'OFFICE', placeId: office }]);
    context = await service.evidenceContext(subject, office);
    expect(context.facts.registration).toMatchObject({ status: 'present', evidenceRefs: [list], value: { registered: true, registeredCategory: 'OFFICE' } });
    expect((await service.evidenceContext(subject, other)).facts.registration)
      .toMatchObject({ status: 'confirmed_absent', value: { registered: false, registeredCategory: null } });

    const later = createPlaceService(tx, clock(new Date(now.getTime() + 14 * DAY)));
    const stale = await later.evidenceContext(subject, office);
    expectShape('context-evidence-context', 'evidenceContext', stale);
    expect(stale.facts.registration).toMatchObject({ status: 'stale', value: { registered: true } });
  }));

  it('keeps the last list when the newest request failed', () => inRolledBack(async (tx) => {
    const office = await addPlace(tx, '회사');
    await addList(tx, 'bookmark_list', daysAgo(3), [{ category: 'OFFICE', placeId: office }]);
    await addList(tx, 'bookmark_list', daysAgo(1), [], 'fetch_failed');
    const context = await createPlaceService(tx, clock()).evidenceContext(subject, office);
    expectShape('context-evidence-context', 'evidenceContext', context);
    expect(context.facts.registration).toMatchObject({ status: 'fetch_failed', value: { registered: true } });
  }));

  it('hides other users, stopped and sensitive places', () => inRolledBack(async (tx) => {
    const service = createPlaceService(tx, clock());
    const mine = await addPlace(tx, '내 장소');
    const stopped = await addPlace(tx, '멈춘 곳', { usageStoppedAt: daysAgo(1) });
    const sensitive = await addPlace(tx, '병원', { sensitive: true });
    await expect(service.evidenceContext('someone-else', mine)).rejects.toThrow('place not found');
    await expect(service.evidenceContext(subject, stopped)).rejects.toThrow('place not found');
    await expect(service.evidenceContext(subject, sensitive)).rejects.toThrow('place not found');
  }));

  it('lists bookmarks by slot, then recent destinations, once each', () => inRolledBack(async (tx) => {
    const home = await addPlace(tx, '집');
    const office = await addPlace(tx, '회사');
    const gym = await addPlace(tx, '헬스장');
    const wash = await addPlace(tx, '세차장', { placeSource: 'intended' });
    const hospital = await addPlace(tx, '병원', { sensitive: true });
    await addList(tx, 'bookmark_list', daysAgo(1), [
      { category: 'DEFAULT', placeId: gym }, { category: 'OFFICE', placeId: office }, { category: 'HOME', placeId: home },
      { category: 'EV_CHARGING_STATION', placeId: null }, { category: 'DEFAULT', placeId: hospital },
    ]);
    await addList(tx, 'recent_destination_list', daysAgo(2), [{ category: null, placeId: wash }, { category: null, placeId: office }]);

    const result = await createPlaceService(tx, clock()).options(user);
    expectShape('context-place-options', 'placeOptions', result);
    expect(result.options.map((o) => [o.name, o.origin, o.registeredCategory])).toEqual([
      ['집', 'bookmark', 'HOME'], ['회사', 'bookmark', 'OFFICE'], ['헬스장', 'bookmark', 'DEFAULT'], ['세차장', 'recent_destination', null],
    ]);
    expect(result.sources.bookmarks.status).toBe('present');
    expect(result.sources.recentDestinations.status).toBe('present');
  }));

  it('tells an empty list from a list never received', () => inRolledBack(async (tx) => {
    const service = createPlaceService(tx, clock());
    const none = await service.options(user);
    expectShape('context-place-options', 'placeOptions', none);
    expect(none).toMatchObject({ dataMode: 'test', options: [], sources: { bookmarks: { status: 'fetch_failed', receivedAt: null } } });

    await addList(tx, 'bookmark_list', daysAgo(1), [{ category: 'HOME', placeId: null }], 'confirmed_absent');
    const empty = await service.options(user);
    expectShape('context-place-options', 'placeOptions', empty);
    expect(empty.options).toEqual([]);
    expect(empty.sources.bookmarks.status).toBe('confirmed_absent');
    expect(empty.sources.recentDestinations).toEqual({ status: 'fetch_failed', receivedAt: null });
  }));
});
