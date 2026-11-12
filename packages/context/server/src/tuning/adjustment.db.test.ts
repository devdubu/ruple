// Offering to change an approved routine, on the local database. Every test runs in a rolled-back transaction.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq } from 'drizzle-orm';
import { runAccumulationJudgment } from '../accumulation/accumulation-store';
import { readCommuteBriefing } from '../commute/commute-briefing';
import { runCommuteJudgment } from '../commute/commute-store';
import * as schema from '../db/schema';
import type { StoredRoutes } from '../external/stored-routes';
import { createDatabase } from '../index';
import { deliverDue } from '../outbox/deliver-outbox';
import { FakeAutomation } from '../outbox/fake-automation';
import { listProposals } from '../proposal/read-proposals';
import { respondToProposal } from '../proposal/respond-to-proposal';
import type { Db, Principal } from '../runtime-types';
import { carWashScenario } from '../synthetic/core-scenarios';
import { buildCommuteScenario, commuteScenario, seoulTime } from '../synthetic/commute-scenario';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from '../testing/clear-subjects';
import { coreJudgedAt, coreSubjects, prepareCoreFlow } from '../testing/core-flow';
import { expectShape } from '../testing/draft-contracts';
import { adjustmentIdFor, runAdjustmentJudgment } from './adjustment-store';
import { recordRoutineReaction } from './record-routine-reaction';
import { recomputeTuning } from './tuning-store';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = commuteScenario.subjectRef;
const user: Principal = { userId: subject, source: 'development' };
const judgedAt = new Date('2026-11-02T00:00:00+09:00');
const DAY = 86_400_000;
const later = (days: number) => new Date(judgedAt.getTime() + days * DAY);
const clock = (at: Date) => ({ now: () => at });
const WORKDAYS = ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'];
const common = { subjectRef: subject, dataMode: 'test', dataOrigin: 'synthetic_seed', usageScope: 'allowed', source: 'fused_location', basis: 'observed', status: 'present' };

async function addZone(tx: Db, kind: 'geofence_exit' | 'geofence_enter', placeId: string, at: Date) {
  const id = randomUUID();
  await tx.insert(schema.evidence).values({ ...common, id, kind: 'visit', placeId, receivedAt: at, observedAt: at });
  await tx.insert(schema.visitObservation).values({ evidenceId: id, visitKind: kind, placeLink: 'direct' });
}

async function commuteAt(tx: Db, homeId: string, officeId: string, hhmm: string, dates = WORKDAYS) {
  for (const date of dates) {
    await addZone(tx, 'geofence_exit', homeId, seoulTime(date, hhmm));
    await addZone(tx, 'geofence_enter', officeId, seoulTime(date, hhmm, 35));
  }
}

async function approve(tx: Db, principal: Principal, proposalId: string, version: number, at: Date, automation = new FakeAutomation(),
  modification?: { departureLocalTime?: string; intervalDays?: number }) {
  await respondToProposal(tx, principal, proposalId, { commandId: randomUUID(), version, response: modification ? 'approved_modified' : 'approved', ...(modification ? { modification } : {}) }, clock(at));
  await deliverDue(tx, automation, clock(at));
  await recomputeTuning(tx, principal.userId, at);
}

const answer = (tx: Db, principal: Principal, proposalId: string, version: number, at: Date, response: 'rejected' | 'approved') =>
  respondToProposal(tx, principal, proposalId, { commandId: randomUUID(), version, response }, clock(at));

describe.skipIf(!url)('adjusting approved routines', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}

  async function withApprovedCommute(run: (tx: Db, ids: { homeId: string; officeId: string; baseId: string; adjustId: string; routineRef: string }) => Promise<void>, modification?: { departureLocalTime: string }) {
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, [subject]);
        await loadScenario(tx, buildCommuteScenario());
        await runCommuteJudgment(tx, subject, 'test', judgedAt);
        const { proposals: [proposal] } = await listProposals(tx, subject);
        await approve(tx, user, proposal.proposalId, proposal.version, judgedAt, new FakeAutomation(), modification);
        const places = await tx.select().from(schema.place).where(eq(schema.place.subjectRef, subject));
        const id = (name: string) => places.find((p) => p.name === name)?.id as string;
        const [base] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, proposal.proposalId));
        await run(tx, { homeId: id(commuteScenario.home.name), officeId: id(commuteScenario.office.name), baseId: proposal.proposalId,
          adjustId: adjustmentIdFor(subject, proposal.proposalId), routineRef: base.approvedRoutineRef as string });
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }
  const adjustmentCards = async (tx: Db) => (await listProposals(tx, subject)).proposals.filter((p) => p.mode === 'adjust');
  const skip = (tx: Db, routineRef: string, at: Date) => recordRoutineReaction(tx, user,
    { eventId: randomUUID(), routineId: routineRef, routineVersion: 1, reaction: 'execution_skipped', occurredAt: at.toISOString() }, clock(at));

  it('offers the time the user now leaves, once, and changes nothing yet', () => withApprovedCommute(async (tx, { homeId, officeId, baseId }) => {
    await commuteAt(tx, homeId, officeId, '07:35');
    const now = later(11);
    expect(await runAdjustmentJudgment(tx, subject, 'test', now)).toEqual({ written: 1 });
    const [card] = await adjustmentCards(tx);
    expectShape('context-routine-proposal', 'proposal', card);
    expect(card).toMatchObject({ routineKind: 'commute', condition: { departureLocalTime: '07:35' }, adjustment: { reason: 'drift', from: { departure: expect.any(String) }, observed: 8 } });
    expect(card.explanation.text).toContain('07:35쯤 출발');
    expect(await runAdjustmentJudgment(tx, subject, 'test', now)).toEqual({ written: 0 });
    const [base] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, baseId));
    expect(base).toMatchObject({ status: 'approved', mode: 'timed' });
  }));

  it('leaves the routine alone while the user still leaves around the approved time', () => withApprovedCommute(async (tx, { homeId, officeId }) => {
    await commuteAt(tx, homeId, officeId, '08:10');
    expect(await runAdjustmentJudgment(tx, subject, 'test', later(11))).toEqual({ written: 0 });
  }));

  it('keeps the routine when the offer is turned down and waits before asking again', () => withApprovedCommute(async (tx, { homeId, officeId, baseId, adjustId }) => {
    await commuteAt(tx, homeId, officeId, '07:35');
    await runAdjustmentJudgment(tx, subject, 'test', later(11));
    await answer(tx, user, adjustId, 1, later(11), 'rejected');
    await recomputeTuning(tx, subject, later(11));
    expect(await runAdjustmentJudgment(tx, subject, 'test', later(12))).toEqual({ written: 0 });
    const [baseTuning] = await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.proposalId, baseId));
    expect(baseTuning).toMatchObject({ blocked: false, suppressedUntil: null, reason: null });
    const [base] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, baseId));
    expect(base.status).toBe('approved');
  }));

  it('changes the routine on approval, and the new time becomes what is compared and shown', () => withApprovedCommute(async (tx, { homeId, officeId, baseId, adjustId, routineRef }) => {
    await commuteAt(tx, homeId, officeId, '07:35');
    await runAdjustmentJudgment(tx, subject, 'test', later(11));
    const automation = new FakeAutomation();
    await answer(tx, user, adjustId, 1, later(11), 'approved');
    const [event] = await tx.select().from(schema.outboxEvent).where(and(eq(schema.outboxEvent.subjectRef, subject), eq(schema.outboxEvent.eventType, 'routine_adjustment_requested')));
    expect(event.payload).toMatchObject({ routineRef, seenVersion: 1, schedule: { type: 'weekly', time: '07:35', days: [1, 2, 3, 4, 5] } });
    await deliverDue(tx, automation, clock(later(11)));
    expect(automation.received.map((r) => r.eventType)).toEqual(['routine_adjustment_requested']);
    const [adjusted] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, adjustId));
    expect(adjusted.status).toBe('approved');
    const [base] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, baseId)).orderBy(desc(schema.routineProposal.version));
    expect(base).toMatchObject({ approvedRoutineRef: routineRef, approvedRoutineVersion: '2' });
    await recomputeTuning(tx, subject, later(11));
    expect(await runAdjustmentJudgment(tx, subject, 'test', later(12))).toEqual({ written: 0 });
    const routes = { carRoute: async () => ({ status: 'unavailable', reason: 'not_configured' }), transitRoute: async () => ({ status: 'unavailable', reason: 'not_configured' }) } as unknown as StoredRoutes;
    expect((await readCommuteBriefing(tx, routes, user, 'phone', later(12))).trip?.departure).toMatchObject({ localTime: '07:35', basis: 'approved' });
  }));

  it('after repeated skips asks for a change, and stops once answered', () => withApprovedCommute(async (tx, { adjustId, routineRef }) => {
    for (const day of [3, 4, 5]) await skip(tx, routineRef, later(day));
    await recomputeTuning(tx, subject, later(5));
    await runAdjustmentJudgment(tx, subject, 'test', later(5));
    const [card] = await adjustmentCards(tx);
    expect(card).toMatchObject({ adjustment: { reason: 'repeated_skips', observed: 3 } });
    await expect(answer(tx, user, adjustId, 1, later(5), 'approved')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await answer(tx, user, adjustId, 1, later(5.5), 'rejected');
    await recomputeTuning(tx, subject, later(5.5));
    await skip(tx, routineRef, later(6));
    await recomputeTuning(tx, subject, later(6));
    const [tuning] = await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.proposalId, ('adjustment' in card ? card.adjustment?.baseProposalId : undefined) as string));
    expect(tuning.skipStreak).toBe(1);
  }));

  it('leaves a routine the user switched off alone', () => withApprovedCommute(async (tx, { homeId, officeId, routineRef }) => {
    await commuteAt(tx, homeId, officeId, '07:35');
    await recordRoutineReaction(tx, user, { eventId: randomUUID(), routineId: routineRef, routineVersion: 1, reaction: 'routine_disabled', occurredAt: later(3).toISOString() }, clock(later(3)));
    await recomputeTuning(tx, subject, later(11));
    expect(await runAdjustmentJudgment(tx, subject, 'test', later(11))).toEqual({ written: 0 });
  }));

  it('brings back the value the user set when a deleted routine is proposed again', () => withApprovedCommute(async (tx, { routineRef, baseId }) => {
    await recordRoutineReaction(tx, user, { eventId: randomUUID(), routineId: routineRef, routineVersion: 1, reaction: 'routine_deleted', occurredAt: later(1).toISOString() }, clock(later(1)));
    await runCommuteJudgment(tx, subject, 'test', later(190));
    const [row] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, baseId)).orderBy(desc(schema.routineProposal.version));
    expect(row).toMatchObject({ version: 2, status: 'proposed' });
    expect(row.estimatedCondition).toMatchObject({ departure: '07:30' });
  }, { departureLocalTime: '07:30' }));

  describe('a card that could only ask', () => {
    const early = new Date('2026-10-07T00:00:00+09:00');
    async function withConfirmCard(run: (tx: Db, proposalId: string) => Promise<void>) {
      try {
        await resource.db.transaction(async (tx) => {
          await clearSubjects(tx, [subject]);
          await loadScenario(tx, buildCommuteScenario());
          await runCommuteJudgment(tx, subject, 'test', early);
          const { proposals: [card] } = await listProposals(tx, subject);
          expect(card.mode).toBe('confirm');
          await run(tx, card.proposalId);
          throw new RolledBack();
        });
      } catch (error) { if (!(error instanceof RolledBack)) throw error; }
    }

    it('becomes a real proposal once the records support one', () => withConfirmCard(async (tx, proposalId) => {
      await runCommuteJudgment(tx, subject, 'test', judgedAt);
      const { proposals } = await listProposals(tx, subject);
      expect(proposals).toHaveLength(1);
      expect(proposals[0]).toMatchObject({ proposalId, version: 2, mode: 'timed' });
      const [first] = await tx.select().from(schema.routineProposal).where(and(eq(schema.routineProposal.proposalId, proposalId), eq(schema.routineProposal.version, 1)));
      expect(first.status).toBe('superseded');
    }));

    it('stays put while the user has put it off, and moves on once the week is over', () => withConfirmCard(async (tx, proposalId) => {
      // A commute "not this time" hides the card for 7 days (tuning/derive-tuning.ts postponeDays).
      await respondToProposal(tx, user, proposalId, { commandId: randomUUID(), version: 1, response: 'postponed' }, clock(later(-3)));
      await runCommuteJudgment(tx, subject, 'test', judgedAt);
      const rows = () => tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, proposalId));
      expect(await rows()).toHaveLength(1);
      await runCommuteJudgment(tx, subject, 'test', later(4));
      expect(await rows()).toHaveLength(2);
    }));
  });

  it('offers the interval the user now keeps for a long-cycle routine', async () => {
    const wash = carWashScenario.subjectRef;
    const washer: Principal = { userId: wash, source: 'development' };
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, coreSubjects);
        await prepareCoreFlow(tx);
        await runAccumulationJudgment(tx, wash, 'test', coreJudgedAt);
        const { proposals } = await listProposals(tx, wash);
        const proposal = proposals.find((p) => p.routineKind === 'accumulation' && p.mode === 'propose');
        if (!proposal) throw new Error('no proposal to approve');
        await approve(tx, washer, proposal.proposalId, proposal.version, coreJudgedAt);
        const [last] = await tx.select().from(schema.placeVisit).where(eq(schema.placeVisit.placeId, proposal.place.placeId)).orderBy(desc(schema.placeVisit.arrivedAt)).limit(1);
        const approvedDays = proposal.routineKind === 'accumulation' ? proposal.condition.intervalDays as number : 0;
        const gap = Math.round(approvedDays * 1.6);
        const arrivals = [1, 2, 3].map((n) => new Date(last.arrivedAt.getTime() + n * gap * DAY));
        for (const arrivedAt of arrivals) {
          await tx.insert(schema.placeVisit).values({ id: randomUUID(), subjectRef: wash, dataMode: 'test', placeId: proposal.place.placeId, arrivedAt, departedAt: new Date(arrivedAt.getTime() + 3_600_000),
            timePrecision: 'exact', strength: 'observed', methodVersion: 'test', includesSynthetic: true, createdAt: arrivedAt });
        }
        const now = new Date(arrivals[2].getTime() + DAY);
        await runAdjustmentJudgment(tx, wash, 'test', now);
        const card = (await listProposals(tx, wash)).proposals.find((p) => p.mode === 'adjust');
        expectShape('context-routine-proposal', 'proposal', card);
        expect(card).toMatchObject({ routineKind: 'accumulation', condition: { intervalDays: gap }, adjustment: { reason: 'drift', from: { intervalDays: approvedDays } } });
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  });
});
