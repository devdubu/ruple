// The proposal list fitted to the moment, on the local database. Every test runs in a rolled-back transaction.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCommuteJudgment } from '../commute/commute-store';
import * as schema from '../db/schema';
import { createDatabase, createProposalService } from '../index';
import { ingestEvidence } from '../ingest/ingest-evidence';
import type { Db, Principal } from '../runtime-types';
import { readMotion } from './moment-store';
import { buildCommuteScenario, commuteScenario } from '../synthetic/commute-scenario';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from '../testing/clear-subjects';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = commuteScenario.subjectRef;
const judgedAt = new Date('2026-11-02T00:00:00+09:00');

describe.skipIf(!url)('proposals for the moment on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}

  async function withCommuteCard(run: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, [subject]);
        await loadScenario(tx, buildCommuteScenario());
        await runCommuteJudgment(tx, subject, 'test', judgedAt);
        await run(tx);
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }
  async function gear(tx: Db, value: string | null, at: Date, confirmedAt?: Date) {
    const id = randomUUID();
    await tx.insert(schema.evidence).values({ id, subjectRef: subject, dataMode: 'test', dataOrigin: 'synthetic_seed', usageScope: 'allowed',
      kind: 'vehicle_state', source: 'vehicle', basis: 'observed', status: value === null ? 'fetch_failed' : 'present',
      receivedAt: at, observedAt: at, lastConfirmedAt: confirmedAt ?? at });
    await tx.insert(schema.vehicleStateReading).values({ evidenceId: id, metric: 'gear', valueText: value });
  }
  const list = (tx: Db, now: Date, surface?: 'phone' | 'car') =>
    createProposalService(tx, { now: () => now }).list(subject, 'proposed', surface ? { surface } : undefined);

  it('empties the car list while driving and brings it back once parked', () => withCommuteCard(async (tx) => {
    const noon = new Date('2026-11-02T12:00:00+09:00');
    expect((await list(tx, noon, 'car')).proposals).toHaveLength(1);
    await gear(tx, 'GEAR_DRIVE', new Date(noon.getTime() - 60_000));
    expect((await list(tx, noon, 'car')).proposals).toHaveLength(0);
    await gear(tx, 'GEAR_PARK', new Date(noon.getTime() - 1_000));
    expect((await list(tx, noon, 'car')).proposals).toHaveLength(1);
  }));

  it('keeps driving when a later gear read fails, since a failed read says nothing (review 2026-11-12 #2)', () => withCommuteCard(async (tx) => {
    const noon = new Date('2026-11-02T12:00:00+09:00');
    await gear(tx, 'GEAR_DRIVE', new Date(noon.getTime() - 60_000));
    await gear(tx, null, new Date(noon.getTime() - 10_000));
    expect((await list(tx, noon, 'car')).proposals).toHaveLength(0);
  }));

  it('keeps an old moving gear hiding the cards, so staleness never shows them to a moving car (review 2026-11-12)', () => withCommuteCard(async (tx) => {
    const noon = new Date('2026-11-02T12:00:00+09:00');
    await gear(tx, 'GEAR_DRIVE', new Date(noon.getTime() - 3_600_000));
    expect((await list(tx, noon, 'car')).proposals).toHaveLength(0);
  }));

  describe('the gear read for the moment', () => {
    const motion = (tx: Db, now: Date) => readMotion(tx, subject, undefined, now);
    const noon = new Date('2026-11-02T12:00:00+09:00');
    const minutesAgo = (m: number) => new Date(noon.getTime() - m * 60_000);

    it('trusts a park gear only while it is still being confirmed', () => withCommuteCard(async (tx) => {
      await gear(tx, 'GEAR_PARK', minutesAgo(60), minutesAgo(1));
      expect(await motion(tx, noon)).toBe('parked');
      expect(await motion(tx, new Date(noon.getTime() + 5 * 60_000))).toBe('unknown');
    }));

    it('falls back to when the reading came when it was never confirmed again', () => withCommuteCard(async (tx) => {
      const id = randomUUID();
      await tx.insert(schema.evidence).values({ id, subjectRef: subject, dataMode: 'test', dataOrigin: 'synthetic_seed', usageScope: 'allowed',
        kind: 'vehicle_state', source: 'vehicle', basis: 'observed', status: 'present', receivedAt: minutesAgo(1), observedAt: null, lastConfirmedAt: null });
      await tx.insert(schema.vehicleStateReading).values({ evidenceId: id, metric: 'gear', valueText: 'GEAR_PARK' });
      expect(await motion(tx, noon)).toBe('parked');
      expect(await motion(tx, new Date(noon.getTime() + 5 * 60_000))).toBe('unknown');
    }));

    it('keeps moving when the gear is old or a later read failed', () => withCommuteCard(async (tx) => {
      await gear(tx, 'GEAR_DRIVE', minutesAgo(60));
      await gear(tx, null, minutesAgo(1));
      expect(await motion(tx, noon)).toBe('moving');
    }));

    it('stays parked while the collector resends the same gear through the ingest (end to end)', () => withCommuteCard(async (tx) => {
      const principal: Principal = { userId: subject, deviceId: 'emulator', source: 'development' };
      const send = (n: number, at: Date) => ingestEvidence(tx, principal, {
        eventId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, dataOrigin: 'emulator_live', deviceReceivedAt: at.toISOString(),
        kind: 'vehicle_state', metric: 'gear', outcome: 'received', valueText: 'GEAR_PARK' }, { now: () => at });
      await send(1, minutesAgo(10));
      expect(await motion(tx, noon)).toBe('unknown');
      // The same value a minute ago only moves the confirmation of the first row, which is enough to trust it again.
      await send(2, minutesAgo(1));
      expect(await motion(tx, noon)).toBe('parked');
    }));
  });

  it('holds the commute card back on the phone around its departure, and not without a surface', () => withCommuteCard(async (tx) => {
    const departure = (await list(tx, judgedAt)).proposals[0];
    expect(departure).toMatchObject({ routineKind: 'commute', condition: { departureLocalTime: '08:05' } });
    const mondayMorning = new Date('2026-11-02T08:00:00+09:00');
    expect((await list(tx, mondayMorning, 'phone')).proposals).toHaveLength(0);
    expect((await list(tx, mondayMorning)).proposals).toHaveLength(1);
    expect((await list(tx, new Date('2026-11-02T19:00:00+09:00'), 'phone')).proposals).toHaveLength(1);
  }));
});
