// Approval → outbox → fake track B → baseline, and baseline reset on a new visit (scenarios S5, S7; decisions B1–B5).
// Every test runs in a transaction that is rolled back. Skipped without CONTEXT_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { stableId } from '../ids';
import { runAccumulationJudgment } from '../accumulation/accumulation-store';
import { refreshBaselines } from '../baseline/baselines';
import { respondToProposal, type ResponseRequest } from '../proposal/respond-to-proposal';
import { type Clock, ContextError, type Db, type Principal } from '../runtime-types';
import { seoulTime } from '../synthetic/commute-scenario';
import {
  buildCoreScenarios, buildMaintenanceAnswer, buildMaintenanceRevisit, carWashScenario, maintenanceScenario,
  singleVisitScenario,
} from '../synthetic/core-scenarios';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from '../testing/clear-subjects';
import { expectShape } from '../testing/draft-contracts';
import { runVisitJudgment, visitIdFor } from '../visit/visit-store';
import { deliverDue, outboxRule } from './deliver-outbox';
import type { ApprovalRequestPayload, BaselineUpdatedPayload } from './events';
import { FakeAutomation } from './fake-automation';

const url = process.env.CONTEXT_DATABASE_URL;
const judgedAt = new Date('2026-11-02T00:00:00+09:00');
const s4 = maintenanceScenario;
const shopId = stableId(`${s4.ref}:place:${s4.place.key}`);
const user = (subjectRef: string): Principal => ({ userId: subjectRef, source: 'development' });
const code = (error: unknown) => (error instanceof ContextError ? error.code : String(error));

/** Clock the test moves forward by hand. */
function clockAt(start: Date) {
  let now = start;
  return { now: () => now, set: (d: Date) => { now = d; }, add: (min: number) => { now = new Date(now.getTime() + min * 60_000); } } satisfies Clock & Record<string, unknown>;
}

describe.skipIf(!url)('approval flow on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function withScenarios(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        // Delivery takes every due event, so earlier local runs of any synthetic user are cleared too.
        await clearSubjects(tx, ['synthetic-user-01', carWashScenario.subjectRef, singleVisitScenario.subjectRef, s4.subjectRef]);
        for (const { rows } of buildCoreScenarios()) await loadScenario(tx, rows);
        for (const subject of [carWashScenario.subjectRef, singleVisitScenario.subjectRef, s4.subjectRef]) {
          await runVisitJudgment(tx, subject, 'test', judgedAt);
        }
        await loadScenario(tx, buildMaintenanceAnswer(visitIdFor(s4.subjectRef, 'test',
          { placeId: shopId, arrivedAt: seoulTime(s4.visit.date, s4.visit.enter) })));
        for (const subject of [carWashScenario.subjectRef, singleVisitScenario.subjectRef, s4.subjectRef]) {
          await runAccumulationJudgment(tx, subject, 'test', judgedAt);
        }
        await work(tx);
        throw new RolledBack();
      });
    } catch (error) {
      if (!(error instanceof RolledBack)) throw error;
    }
  }
  const proposalOf = async (tx: Db, subjectRef: string) =>
    (await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.subjectRef, subjectRef)))[0];
  const responseOf = async (tx: Db, id: string) =>
    (await tx.select().from(schema.proposalResponse).where(eq(schema.proposalResponse.id, id)))[0];
  const outboxOf = async (tx: Db, subjectRef: string) =>
    tx.select().from(schema.outboxEvent).where(eq(schema.outboxEvent.subjectRef, subjectRef));
  const approve = (commandId: string, extra: Partial<ResponseRequest> = {}): ResponseRequest =>
    ({ commandId, version: 1, response: 'approved', ...extra });

  it('S5 success: approval queues one request with a place copy; B succeeds; the baseline appears', async () => {
    await withScenarios(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const proposal = await proposalOf(tx, s4.subjectRef);
      const result = await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('cmd-1'), clock);
      expect(result.approval?.state).toBe('pending');

      const [event] = await outboxOf(tx, s4.subjectRef);
      expect(event).toMatchObject({ eventType: 'routine_approval_requested', status: 'pending', attempts: 0,
        aggregateRef: result.responseId });
      expect((await responseOf(tx, result.responseId)).approvalRequestRef).toBe(event.id);
      const payload = event.payload as ApprovalRequestPayload;
      expect(payload.commandRef).toBe(event.eventKey);
      expect(payload.place).toMatchObject({ name: s4.place.name, address: s4.place.address, latitude: s4.place.latitude });
      expect(payload.condition).toMatchObject({ kind: 'maintenance', thresholdKm: 15_000, thresholdMonths: 12 });
      expectShape('context-routine-approval-request', null, payload);

      const b = new FakeAutomation('succeed');
      expect((await deliverDue(tx, b, clock)).map((r) => r.outcome)).toEqual(['succeeded']);
      const response = await responseOf(tx, result.responseId);
      expect(response.approvalState).toBe('succeeded');
      const approved = await proposalOf(tx, s4.subjectRef);
      expect(approved.status).toBe('approved');
      expect(approved.approvedRoutineRef).toMatch(/^fake-routine-/);

      const [baseline] = await tx.select().from(schema.accumulationBaseline)
        .where(eq(schema.accumulationBaseline.subjectRef, s4.subjectRef));
      expect(baseline).toMatchObject({ item: 'engine_oil', baselineOdometerKm: 31_840.5, thresholdKm: 15_000,
        thresholdDays: 365, thresholdSource: 'official', state: 'active', routineRef: approved.approvedRoutineRef });
      expect(baseline.nextDueAt?.toISOString()).toBe(new Date('2027-05-09T10:20:00+09:00').toISOString());
      // Nothing is due any more.
      expect(await deliverDue(tx, b, clock)).toEqual([]);
    });
  });

  it('S5 failure: B says failed; the reason is kept and the user can approve again (B3)', async () => {
    await withScenarios(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const proposal = await proposalOf(tx, s4.subjectRef);
      const first = await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('cmd-1'), clock);
      await deliverDue(tx, new FakeAutomation('fail'), clock);
      const response = await responseOf(tx, first.responseId);
      expect(response).toMatchObject({ approvalState: 'failed', approvalDetail: { reason: 'fake track B: fail' } });
      expect((await proposalOf(tx, s4.subjectRef)).status).toBe('proposed');
      expect(await tx.select().from(schema.accumulationBaseline)
        .where(eq(schema.accumulationBaseline.subjectRef, s4.subjectRef))).toEqual([]);

      const again = await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('cmd-2'), clock);
      expect(again.approval?.state).toBe('pending');
      expect(await outboxOf(tx, s4.subjectRef)).toHaveLength(2);
    });
  });

  it('S5 no answer: unknown, retried on schedule, and a later answer still lands; six silent tries stop (B2)', async () => {
    await withScenarios(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const proposal = await proposalOf(tx, s4.subjectRef);
      const result = await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('cmd-1'), clock);
      const b = new FakeAutomation('silent');

      expect((await deliverDue(tx, b, clock))[0].outcome).toBe('no_answer');
      expect((await responseOf(tx, result.responseId)).approvalState).toBe('unknown');
      // Not due again before the first retry delay; an unknown approval cannot be answered twice.
      expect(await deliverDue(tx, b, clock)).toEqual([]);
      await expect(respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('cmd-2'), clock))
        .rejects.toSatisfy((e) => code(e) === 'CONFLICT');

      clock.add(outboxRule.retryDelaysMin[0]);
      b.behavior = 'succeed';
      expect((await deliverDue(tx, b, clock))[0]).toMatchObject({ outcome: 'succeeded', attempts: 2 });
      expect((await responseOf(tx, result.responseId)).approvalState).toBe('succeeded');
    });
  });

  it('stops after six attempts without an answer', async () => {
    await withScenarios(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const proposal = await proposalOf(tx, s4.subjectRef);
      await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('cmd-1'), clock);
      const b = new FakeAutomation('silent');
      await deliverDue(tx, b, clock);
      for (const delay of outboxRule.retryDelaysMin) {
        clock.add(delay);
        await deliverDue(tx, b, clock);
      }
      const [event] = await outboxOf(tx, s4.subjectRef);
      expect(event).toMatchObject({ status: 'dead', attempts: 6, nextAttemptAt: null });
      expect(b.received).toHaveLength(6);
      clock.add(24 * 60);
      expect(await deliverDue(tx, b, clock)).toEqual([]);
    });
  });

  it('S7: a shop revisit resets the baseline only once the item is answered, and tells B', async () => {
    await withScenarios(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const proposal = await proposalOf(tx, s4.subjectRef);
      await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('cmd-1'), clock);
      const b = new FakeAutomation('succeed');
      await deliverDue(tx, b, clock);

      const revisitJudged = new Date(s4.revisitJudgedAt);
      await loadScenario(tx, buildMaintenanceRevisit());
      await runVisitJudgment(tx, s4.subjectRef, 'test', revisitJudged);
      // A shop visit alone does not say what was serviced (D12).
      expect(await refreshBaselines(tx, s4.subjectRef, 'test', revisitJudged)).toEqual([]);

      const revisitId = visitIdFor(s4.subjectRef, 'test',
        { placeId: shopId, arrivedAt: seoulTime(s4.revisit.date, s4.revisit.enter) });
      await loadScenario(tx, buildMaintenanceAnswer(revisitId, 'revisit'));
      const [update] = await refreshBaselines(tx, s4.subjectRef, 'test', revisitJudged);
      expect(update).toMatchObject({ visitId: revisitId, baselineOdometerKm: s4.revisit.km });
      // 12 months come before 15,000 km at about 39 km a day.
      expect(update.nextDueAt?.toISOString()).toBe(new Date('2027-11-10T10:00:00+09:00').toISOString());
      expect(await refreshBaselines(tx, s4.subjectRef, 'test', revisitJudged)).toEqual([]);

      const events = await tx.select().from(schema.outboxEvent).where(and(
        eq(schema.outboxEvent.subjectRef, s4.subjectRef), eq(schema.outboxEvent.eventType, 'baseline_updated')));
      expect(events).toHaveLength(1);
      expect(events[0].payload as BaselineUpdatedPayload).toMatchObject({ reason: 'new_visit', item: 'engine_oil',
        nextDueAt: update.nextDueAt?.toISOString() });
      expectShape('context-baseline-updated', null, events[0].payload);
      clock.set(revisitJudged);
      expect((await deliverDue(tx, b, clock))[0]).toMatchObject({ eventType: 'baseline_updated', outcome: 'succeeded' });
    });
  });

  it('S3 ask card: approval needs an interval; the chosen one becomes the user threshold', async () => {
    await withScenarios(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const subject = singleVisitScenario.subjectRef;
      const proposal = await proposalOf(tx, subject);
      await expect(respondToProposal(tx, user(subject), proposal.proposalId, approve('cmd-1'), clock))
        .rejects.toSatisfy((e) => code(e) === 'INVALID_REQUEST');
      await expect(respondToProposal(tx, user(subject), proposal.proposalId,
        approve('cmd-2', { response: 'approved_modified', modification: { intervalDays: 7 } }), clock))
        .rejects.toSatisfy((e) => code(e) === 'INVALID_REQUEST');
      await expect(respondToProposal(tx, user(subject), proposal.proposalId,
        approve('cmd-3', { response: 'approved_modified', modification: { departureLocalTime: '08:00' } }), clock))
        .rejects.toSatisfy((e) => code(e) === 'INVALID_REQUEST');

      await respondToProposal(tx, user(subject), proposal.proposalId,
        approve('cmd-4', { response: 'approved_modified', modification: { intervalDays: 30 } }), clock);
      const [event] = await outboxOf(tx, subject);
      expect((event.payload as ApprovalRequestPayload).condition).toMatchObject({ intervalDays: 30, thresholdSource: 'user' });
      expectShape('context-routine-approval-request', null, event.payload);
      await deliverDue(tx, new FakeAutomation('succeed'), clock);
      const [baseline] = await tx.select().from(schema.accumulationBaseline)
        .where(eq(schema.accumulationBaseline.subjectRef, subject));
      expect(baseline).toMatchObject({ item: 'visit', thresholdDays: 30, thresholdSource: 'user' });
      expect(baseline.nextDueAt?.toISOString()).toBe(new Date('2026-11-16T11:00:00+09:00').toISOString());
    });
  });

  it('postponing hides the proposal for 30 days; maintenance cannot be approved with changes', async () => {
    await withScenarios(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const carWash = await proposalOf(tx, carWashScenario.subjectRef);
      await respondToProposal(tx, user(carWashScenario.subjectRef), carWash.proposalId,
        { commandId: 'cmd-1', version: 1, response: 'postponed' }, clock);
      expect((await proposalOf(tx, carWashScenario.subjectRef)).hiddenUntil?.toISOString())
        .toBe(new Date('2026-12-02T09:00:00+09:00').toISOString());
      expect(await outboxOf(tx, carWashScenario.subjectRef)).toEqual([]);

      const shop = await proposalOf(tx, s4.subjectRef);
      await expect(respondToProposal(tx, user(s4.subjectRef), shop.proposalId,
        approve('cmd-2', { response: 'approved_modified', modification: { intervalDays: 30 } }), clock))
        .rejects.toSatisfy((e) => code(e) === 'INVALID_REQUEST');
    });
  });
});
