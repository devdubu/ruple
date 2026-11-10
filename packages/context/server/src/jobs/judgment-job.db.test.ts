// The judgment job on the local database: collector inputs turn into a visit with no command run in between.
// Every test runs in a transaction that is rolled back. Skipped without CONTEXT_DATABASE_URL.
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { geofencesFor } from '../ingest/geofences';
import { ingestEvidence, type IngestRequest, type PlaceItem } from '../ingest/ingest-evidence';
import type { Db, Principal } from '../runtime-types';
import { clearSubjects } from '../testing/clear-subjects';
import { createJudgmentJob, judgeSubject } from './judgment-job';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = 'synthetic-job-01';
const user: Principal = { userId: subject, deviceId: 'emulator', source: 'development' };
const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const common = (n: number, at: string) => ({ eventId: key(n), dataOrigin: 'emulator_live' as const, deviceReceivedAt: at });
const place: PlaceItem = { name: '42dot', address: '서울시 강남구 남부순환로 2621', latitude: 37.48544722, longitude: 127.03636666,
  poiId: '36khp37hh8gqcm5nqhe5', poiSubId: null, poiProvider: '' };

describe.skipIf(!url)('judgment job on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function inRolledBackTransaction(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => { await clearSubjects(tx, [subject]); await work(tx); throw new RolledBack(); });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }
  const visitsOf = (tx: Db) => tx.select().from(schema.placeVisit).where(and(eq(schema.placeVisit.subjectRef, subject), eq(schema.placeVisit.dataMode, 'test')));

  async function collectOneVisit(tx: Db, clock: { now(): Date }) {
    const send = (request: IngestRequest) => ingestEvidence(tx, user, request, clock);
    await send({ ...common(1, '2026-11-09T00:00:00.000Z'), kind: 'recent_destination_list', firstSinceAppStart: true, outcome: 'received', items: [place] });
    const [zone] = (await geofencesFor(tx, user, 'emulator_live', clock)).geofences;
    await send({ ...common(2, '2026-11-09T00:00:00.000Z'), kind: 'destination_intent', event: 'route_started', destinationName: '42dot', plannedDurationS: 1200, plannedDistanceM: 12000 });
    await send({ ...common(3, '2026-11-09T00:00:01.000Z'), kind: 'destination_intent', event: 'destination_read', destination: place });
    const transition = (n: number, at: string, value: 'ENTER' | 'EXIT'): IngestRequest =>
      ({ ...common(n, at), kind: 'geofence_transition', observedAt: at, geofenceId: zone.geofenceId, alertId: 'alert-1', transition: value });
    await send(transition(4, '2026-11-09T00:20:00.000Z', 'ENTER'));
    await send(transition(5, '2026-11-09T01:20:00.000Z', 'EXIT'));
  }

  it('makes a visit from new evidence with no command run', () => inRolledBackTransaction(async (tx) => {
    const clock = { now: () => new Date('2026-11-09T02:00:00.000Z') };
    const job = createJudgmentJob(tx, clock);
    await collectOneVisit(tx, { now: () => new Date('2026-11-09T02:00:30.000Z') });
    clock.now = () => new Date('2026-11-09T02:01:00.000Z');
    expect((await job.runOnce()).judged).toBeGreaterThanOrEqual(1);
    const visits = await visitsOf(tx);
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({ strength: 'certain' });
  }));

  it('leaves history received before the job started alone', () => inRolledBackTransaction(async (tx) => {
    await collectOneVisit(tx, { now: () => new Date('2026-11-09T02:00:00.000Z') });
    const job = createJudgmentJob(tx, { now: () => new Date('2026-11-09T03:00:00.000Z') });
    await job.runOnce();
    expect(await visitsOf(tx)).toHaveLength(0);
  }));

  it('gives the same result when a subject is judged twice', () => inRolledBackTransaction(async (tx) => {
    await collectOneVisit(tx, { now: () => new Date('2026-11-09T02:00:00.000Z') });
    const now = new Date('2026-11-09T02:01:00.000Z');
    expect(await judgeSubject(tx, subject, 'test', now)).toBe(true);
    const first = await visitsOf(tx);
    expect(await judgeSubject(tx, subject, 'test', now)).toBe(true);
    expect((await visitsOf(tx)).map((v) => v.id)).toEqual(first.map((v) => v.id));
  }));

  it('steps aside while another connection holds the subject', async () => {
    const other = createDatabase(url as string);
    try {
      await resource.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`context-judgment:test:${subject}`}))`);
        expect(await judgeSubject(other.db, subject, 'test', new Date('2026-11-09T02:01:00.000Z'))).toBe(false);
      });
    } finally { await other.close(); }
  });
});
