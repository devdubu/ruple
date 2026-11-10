// The commute briefing from stored places and vehicle values. Every test runs in a rolled-back transaction.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { StoredRoutes } from '../external/stored-routes';
import { createDatabase } from '../index';
import type { Db, Principal } from '../runtime-types';
import { buildCommuteScenario, commuteScenario, seoulTime } from '../synthetic/commute-scenario';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from '../testing/clear-subjects';
import { expectShape } from '../testing/draft-contracts';
import { commuteHabit, readCommuteBriefing, nextDeparture } from './commute-briefing';
import { runCommuteJudgment } from './commute-store';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = commuteScenario.subjectRef;
const user: Principal = { userId: subject, source: 'development' };
const judgedAt = new Date('2026-11-02T00:00:00+09:00');
const fetchedAt = '2026-11-01T14:00:00.000Z';

function fakeRoutes(overrides: Partial<StoredRoutes> = {}) {
  const seen = { carDepartAt: [] as (Date | undefined)[], cars: 0, transits: 0 };
  const routes: StoredRoutes = {
    carRoute: async (_from, _to, departAt) => {
      seen.cars += 1; seen.carDepartAt.push(departAt);
      return { status: 'ok', fetchedAt, durationS: 2400, distanceM: 24_000, tollWon: 1200 };
    },
    transitRoute: async () => {
      seen.transits += 1;
      return { status: 'ok', fetchedAt, durationS: 3900, walkS: 540, transfers: 1, fareWon: 1650, modes: ['WALK', 'SUBWAY'] };
    },
    searchPlaces: async () => ({ status: 'unavailable', reason: 'no_result' }),
    ...overrides,
  };
  return { routes, seen };
}

const common = { subjectRef: subject, dataMode: 'test', dataOrigin: 'synthetic_seed', usageScope: 'allowed' };

async function addReading(tx: Db, metric: string, receivedAt: Date, value: number | string, extra: Partial<typeof schema.evidence.$inferInsert> = {}) {
  const id = randomUUID();
  await tx.insert(schema.evidence).values({ ...common, id, kind: 'vehicle_state', source: 'vehicle', basis: 'observed', status: 'present', receivedAt, ...extra });
  await tx.insert(schema.vehicleStateReading).values({ evidenceId: id, metric, ...(typeof value === 'number' ? { valueNumber: value } : { valueText: value }) });
}

async function addNavigation(tx: Db, placeId: string | null, receivedAt: Date, hasDestination = true) {
  const id = randomUUID();
  await tx.insert(schema.evidence).values({ ...common, id, kind: 'current_destination', source: 'navihelper', basis: 'intended', status: 'present', receivedAt, placeId });
  await tx.insert(schema.destinationObservation).values({
    evidenceId: id, intentEvent: 'route_started', destinationName: hasDestination ? '합성 회사' : null, hasDestination,
    plannedDurationS: 2000, plannedDistanceM: 23_000,
  });
}

describe('next departure', () => {
  const weekdays = [1, 2, 3, 4, 5];
  it('finds the next weekday in Korea time', () => {
    // Sunday 2026-11-01 15:00 UTC is Monday 00:00 in Korea.
    expect(nextDeparture('08:05', weekdays, new Date('2026-11-01T15:00:00Z'))?.toISOString()).toBe('2026-11-01T23:05:00.000Z');
    // Friday evening in Korea moves to Monday.
    expect(nextDeparture('08:05', weekdays, new Date('2026-11-06T10:00:00Z'))?.toISOString()).toBe('2026-11-08T23:05:00.000Z');
  });
  it('keeps today for an hour after the usual time, then moves on', () => {
    const today = '2026-11-02T23:05:00.000Z';
    expect(nextDeparture('08:05', weekdays, new Date('2026-11-02T23:50:00Z'))?.toISOString()).toBe(today);
    expect(nextDeparture('08:05', weekdays, new Date('2026-11-03T00:30:00Z'))?.toISOString()).toBe('2026-11-03T23:05:00.000Z');
  });
  it('accepts Sunday written as 7 and answers nothing for no days', () => {
    expect(nextDeparture('09:00', [7], new Date('2026-11-02T00:00:00Z'))?.toISOString()).toBe('2026-11-08T00:00:00.000Z');
    expect(nextDeparture('09:00', [], new Date('2026-11-02T00:00:00Z'))).toBeNull();
  });
});

describe('my commute habit', () => {
  const now = new Date('2026-11-07T00:00:00+09:00');
  const zone = (kind: 'geofence_exit' | 'geofence_enter', placeId: string, iso: string) => ({ evidenceId: iso + kind, placeId, kind, at: new Date(iso), synthetic: true });
  const drive = (date: string, out: string, arrive: string) => [zone('geofence_exit', 'home', `${date}T${out}:00+09:00`), zone('geofence_enter', 'office', `${date}T${arrive}:00+09:00`)];
  it('takes the middle of my weekday drives from home to the office', () => {
    const visits = [...drive('2026-11-02', '08:00', '08:30'), ...drive('2026-11-03', '08:05', '08:40'), ...drive('2026-11-04', '07:55', '08:20'),
      ...drive('2026-11-01', '10:00', '10:10')];
    expect(commuteHabit(visits, 'home', 'office', now)).toEqual({ usualDriveS: 1800, driveDays: 3, weekdays: 20, windowDays: 28 });
  });
  it('waits for three drives and ignores what cannot be one drive', () => {
    const visits = [...drive('2026-11-02', '08:00', '08:30'), ...drive('2026-11-03', '06:00', '11:30'), ...drive('2026-11-04', '08:00', '08:01')];
    expect(commuteHabit(visits, 'home', 'office', now)).toMatchObject({ usualDriveS: null, driveDays: 1 });
  });
});

describe.skipIf(!url)('commute briefing on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}
  async function withCommute(run: (tx: Db, places: { home: string; office: string }) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, [subject]);
        await loadScenario(tx, buildCommuteScenario());
        await runCommuteJudgment(tx, subject, 'test', judgedAt);
        const places = await tx.select().from(schema.place).where(eq(schema.place.subjectRef, subject));
        const id = (name: string) => places.find((p) => p.name === name)?.id as string;
        await run(tx, { home: id(commuteScenario.home.name), office: id(commuteScenario.office.name) });
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }

  it('predicts the usual departure on the phone and compares it with transit', () => withCommute(async (tx) => {
    const { routes, seen } = fakeRoutes();
    const briefing = await readCommuteBriefing(tx, routes, user, 'phone', judgedAt);
    expectShape('context-commute-briefing', 'commuteBriefing', briefing);
    expect(briefing.trip?.from.name).toBe(commuteScenario.home.name);
    expect(briefing.trip?.departure).toMatchObject({ basis: 'pattern', at: expect.stringContaining('2026-11-01T23:') });
    expect(briefing.trip?.car).toMatchObject({ status: 'ok', source: 'tmap', basis: 'predicted' });
    expect(briefing.trip?.comparison).toEqual({ faster: 'car', differenceS: 1500, sameTime: false });
    expect(seen.carDepartAt[0]?.toISOString()).toBe(briefing.trip?.departure?.at);
    // The scenario drives 33 to 37 minutes; usual comes from those records, not from TMAP.
    expect(briefing.trip?.habit.usualDriveS).toBeGreaterThanOrEqual(33 * 60);
    expect(briefing.trip?.habit.usualDriveS).toBeLessThanOrEqual(37 * 60);
    expect(briefing.trip?.habit.driveDays).toBeGreaterThan(10);
  }));

  it('uses today\'s traffic when departure is close', () => withCommute(async (tx) => {
    const { routes, seen } = fakeRoutes();
    const first = await readCommuteBriefing(tx, routes, user, 'phone', judgedAt);
    const near = new Date(new Date(first.trip?.departure?.at as string).getTime() - 10 * 60_000);
    const briefing = await readCommuteBriefing(tx, routes, user, 'phone', near);
    expect(seen.carDepartAt[1]).toBeUndefined();
    expect(briefing.trip?.car).toMatchObject({ basis: 'now' });
    expect(briefing.trip?.comparison?.sameTime).toBe(true);
  }));

  it('prefers the time the user approved', () => withCommute(async (tx) => {
    const [proposal] = await tx.select().from(schema.routineProposal)
      .where(and(eq(schema.routineProposal.subjectRef, subject), eq(schema.routineProposal.routineKind, 'commute')));
    await tx.insert(schema.proposalResponse).values({
      id: randomUUID(), subjectRef: subject, proposalId: proposal.proposalId, version: proposal.version, response: 'approved_modified',
      modification: { departureLocalTime: '07:30' }, commandRef: 'test-command', requestDigest: 'test-digest', respondedAt: judgedAt,
    });
    const briefing = await readCommuteBriefing(tx, fakeRoutes().routes, user, 'phone', judgedAt);
    expect(briefing.trip?.departure).toEqual({ localTime: '07:30', at: '2026-11-01T22:30:00.000Z', basis: 'approved' });
  }));

  it('uses the navigation estimate in the car only while it is guiding to the office', () => withCommute(async (tx, { office, home }) => {
    const { routes, seen } = fakeRoutes();
    await addNavigation(tx, office, new Date(judgedAt.getTime() - 5 * 60_000));
    const guiding = await readCommuteBriefing(tx, routes, user, 'car', judgedAt);
    expectShape('context-commute-briefing', 'commuteBriefing', guiding);
    expect(guiding.trip?.car).toMatchObject({ source: 'pleos_navigation', durationS: 2000, basis: 'now' });
    expect(seen.cars).toBe(0);

    expect((await readCommuteBriefing(tx, routes, user, 'phone', judgedAt)).trip?.car).toMatchObject({ source: 'tmap' });
    const later = new Date(judgedAt.getTime() + 11 * 60_000);
    expect((await readCommuteBriefing(tx, routes, user, 'car', later)).trip?.car).toMatchObject({ source: 'tmap' });

    await addNavigation(tx, home, new Date(judgedAt.getTime() - 60_000));
    expect((await readCommuteBriefing(tx, routes, user, 'car', judgedAt)).trip?.car).toMatchObject({ source: 'tmap' });
    await addNavigation(tx, office, new Date(judgedAt.getTime() - 30_000));
    await addNavigation(tx, null, new Date(judgedAt.getTime() - 10_000), false);
    expect((await readCommuteBriefing(tx, routes, user, 'car', judgedAt)).trip?.car).toMatchObject({ source: 'tmap' });
  }));

  it('says what is unavailable and keeps everything else', () => withCommute(async (tx) => {
    await addReading(tx, 'ev_soc_percent', judgedAt, 62);
    const { routes } = fakeRoutes({ transitRoute: async () => ({ status: 'unavailable', reason: 'quota_exceeded' }) });
    const briefing = await readCommuteBriefing(tx, routes, user, 'phone', judgedAt);
    expectShape('context-commute-briefing', 'commuteBriefing', briefing);
    expect(briefing.trip?.transit).toEqual({ status: 'unavailable', reason: 'quota_exceeded' });
    expect(briefing.trip?.car).toMatchObject({ status: 'ok' });
    expect(briefing.trip?.comparison).toBeNull();
    expect(briefing.vehicle).toHaveLength(1);
  }));

  it('shows the latest value of each vehicle metric, marks an old one, and ignores what it should not show', () => withCommute(async (tx) => {
    const day = 86_400_000;
    await addReading(tx, 'ev_soc_percent', new Date(judgedAt.getTime() - day), 80);
    await addReading(tx, 'ev_soc_percent', new Date(judgedAt.getTime() - 3_600_000), 62);
    await addReading(tx, 'door_lock', new Date(judgedAt.getTime() - 20 * day), 'LOCKED');
    await addReading(tx, 'gear', judgedAt, 'P');
    const briefing = await readCommuteBriefing(tx, fakeRoutes().routes, user, 'phone', judgedAt);
    expect(Object.fromEntries(briefing.vehicle.map((f) => [f.metric, [f.value, f.status]]))).toMatchObject({
      ev_soc_percent: [62, 'present'], door_lock: ['LOCKED', 'stale'],
    });
    expect(briefing.vehicle.some((f) => (f.metric as string) === 'gear')).toBe(false);
  }));

  it('reads only the signed-in vehicle when the identity names one', () => withCommute(async (tx) => {
    await addReading(tx, 'ev_soc_percent', judgedAt, 10, { vehicleRef: 'other-car' });
    const briefing = await readCommuteBriefing(tx, fakeRoutes().routes, { ...user, vehicleId: commuteScenario.vehicleRef }, 'car', judgedAt);
    expect(briefing.vehicle.find((f) => f.value === 10)).toBeUndefined();
  }));

  it('names the missing place without calling TMAP, and shows nothing of another user', () => withCommute(async (tx, { office }) => {
    const { routes, seen } = fakeRoutes();
    await tx.update(schema.place).set({ usageStoppedAt: seoulTime('2026-10-31', '09:00') }).where(eq(schema.place.id, office));
    const briefing = await readCommuteBriefing(tx, routes, user, 'phone', judgedAt);
    expectShape('context-commute-briefing', 'commuteBriefing', briefing);
    expect(briefing).toMatchObject({ trip: null, missingPlaces: ['office'] });
    expect(seen.cars + seen.transits).toBe(0);

    const stranger = await readCommuteBriefing(tx, routes, { userId: 'nobody-else', source: 'development' }, 'phone', judgedAt);
    expect(stranger).toMatchObject({ trip: null, missingPlaces: ['home', 'office'], vehicle: [] });
  }));
});
