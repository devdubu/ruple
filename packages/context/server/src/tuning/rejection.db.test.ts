// A rejected commute rests for two weeks, and comes back sooner only when the user's departure has clearly moved.
// Every test runs in a rolled-back transaction. Skipped without CONTEXT_DATABASE_URL.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq } from 'drizzle-orm';
import { runCommuteJudgment } from '../commute/commute-store';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { listProposals } from '../proposal/read-proposals';
import { respondToProposal } from '../proposal/respond-to-proposal';
import type { Db, Principal } from '../runtime-types';
import { buildCommuteScenario, commuteScenario, seoulTime } from '../synthetic/commute-scenario';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from '../testing/clear-subjects';
import { recomputeTuning } from './tuning-store';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = commuteScenario.subjectRef;
const user: Principal = { userId: subject, source: 'development' };
const judgedAt = new Date('2026-11-02T00:00:00+09:00');
const DAY = 86_400_000;
const later = (days: number) => new Date(judgedAt.getTime() + days * DAY);
const common = { subjectRef: subject, dataMode: 'test', dataOrigin: 'synthetic_seed', usageScope: 'allowed', source: 'fused_location', basis: 'observed', status: 'present' };
/** Every weekday from 3 November, enough to move the 28-day median. */
const WORKDAYS = ['03', '04', '05', '06', '09', '10', '11', '12', '13', '16', '17', '18', '19', '20', '23', '24']
  .map((d) => `2026-11-${d}`);

async function addZone(tx: Db, kind: 'geofence_exit' | 'geofence_enter', placeId: string, at: Date) {
  const id = randomUUID();
  await tx.insert(schema.evidence).values({ ...common, id, kind: 'visit', placeId, receivedAt: at, observedAt: at });
  await tx.insert(schema.visitObservation).values({ evidenceId: id, visitKind: kind, placeLink: 'direct' });
}

describe.skipIf(!url)('a rejected commute on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}

  async function rejectedCommute(run: (tx: Db, ids: { proposalId: string; departure: string; homeId: string; officeId: string }) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, [subject]);
        await loadScenario(tx, buildCommuteScenario());
        await runCommuteJudgment(tx, subject, 'test', judgedAt);
        const { proposals: [proposal] } = await listProposals(tx, subject);
        await respondToProposal(tx, user, proposal.proposalId, { commandId: randomUUID(), version: proposal.version, response: 'rejected' },
          { now: () => judgedAt });
        await recomputeTuning(tx, subject, judgedAt);
        const places = await tx.select().from(schema.place).where(eq(schema.place.subjectRef, subject));
        const id = (name: string) => places.find((p) => p.name === name)?.id as string;
        await run(tx, { proposalId: proposal.proposalId, departure: (proposal.condition as { departureLocalTime: string }).departureLocalTime,
          homeId: id(commuteScenario.home.name), officeId: id(commuteScenario.office.name) });
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }
  const latest = async (tx: Db, proposalId: string) => (await tx.select().from(schema.routineProposal)
    .where(and(eq(schema.routineProposal.proposalId, proposalId))).orderBy(desc(schema.routineProposal.version)).limit(1))[0];
  const commuteAt = async (tx: Db, homeId: string, officeId: string, hhmm: string, until: Date) => {
    for (const date of WORKDAYS.filter((d) => seoulTime(d, hhmm) < until)) {
      await addZone(tx, 'geofence_exit', homeId, seoulTime(date, hhmm));
      await addZone(tx, 'geofence_enter', officeId, seoulTime(date, hhmm, 35));
    }
  };

  it('rests two weeks while nothing changes, then offers it again', () => rejectedCommute(async (tx, { proposalId }) => {
    await runCommuteJudgment(tx, subject, 'test', later(13));
    expect(await latest(tx, proposalId)).toMatchObject({ version: 1, status: 'rejected' });
    await runCommuteJudgment(tx, subject, 'test', later(14));
    expect(await latest(tx, proposalId)).toMatchObject({ version: 2, status: 'proposed' });
  }));

  it('comes back before two weeks only once the departure has clearly moved', () => rejectedCommute(async (tx, { proposalId, departure, homeId, officeId }) => {
    expect(departure).toBe('08:05');
    await commuteAt(tx, homeId, officeId, '07:20', later(30));
    let returned: { day: number; departure: unknown } | null = null;
    for (let day = 1; day < 14 && !returned; day += 1) {
      const { decision } = await runCommuteJudgment(tx, subject, 'test', later(day));
      const row = await latest(tx, proposalId);
      if (row.version === 2) returned = { day, departure: (row.estimatedCondition as { departure: string }).departure };
      else expect(decision.departure === undefined || Math.abs(minutes(decision.departure) - minutes(departure)) < 20).toBe(true);
    }
    // Seven departures after the rejection (3–11 November) are the least the adjustment rule reads.
    expect(returned).toEqual({ day: 10, departure: '07:20' });
    const { proposals: [card] } = await listProposals(tx, subject, 'proposed', later(10));
    expect(card.explanation.text).toContain('지난번 제안 뒤 평일 7일 중 7일, 07:20 전후');
  }));

  it('does not come back early when the departure barely moved', () => rejectedCommute(async (tx, { proposalId, homeId, officeId }) => {
    await commuteAt(tx, homeId, officeId, '07:55', later(30));
    await runCommuteJudgment(tx, subject, 'test', later(13));
    expect(await latest(tx, proposalId)).toMatchObject({ version: 1, status: 'rejected' });
  }));

  it('after the rest, judges only the days since the rejection', () => rejectedCommute(async (tx, { proposalId, homeId, officeId }) => {
    // Departures since then swing between 06:55 and 07:45: no clear new time, and nothing near the rejected 08:05.
    for (const [i, date] of WORKDAYS.entries()) {
      const hhmm = i % 2 ? '07:45' : '06:55';
      await addZone(tx, 'geofence_exit', homeId, seoulTime(date, hhmm));
      await addZone(tx, 'geofence_enter', officeId, seoulTime(date, hhmm, 35));
    }
    await runCommuteJudgment(tx, subject, 'test', later(14));
    const row = await latest(tx, proposalId);
    expect(row).toMatchObject({ version: 2, status: 'proposed', mode: 'confirm' });
    expect((row.estimatedCondition as { departure: string | null }).departure).toBeNull();
  }));

  it('stays away after a second rejection, however the departure moves', () => rejectedCommute(async (tx, { proposalId, homeId, officeId }) => {
    await runCommuteJudgment(tx, subject, 'test', later(14));
    const second = await latest(tx, proposalId);
    await respondToProposal(tx, user, proposalId, { commandId: randomUUID(), version: second.version, response: 'rejected' }, { now: () => later(14) });
    await commuteAt(tx, homeId, officeId, '07:20', later(60));
    await runCommuteJudgment(tx, subject, 'test', later(60));
    expect(await latest(tx, proposalId)).toMatchObject({ version: 2, status: 'rejected' });
  }));
});

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
