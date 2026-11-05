// Reproductions of the 2026-11-05 code review findings (#1, #2, #3, #6, #7) on the local database (rolled back).
// Skipped without CONTEXT_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { stableId } from '../ids';
import { readAccumulationInput, saveAccumulationDecision } from '../accumulation/accumulation-store';
import { judgeAccumulation, type MaintenanceDecision } from '../accumulation/judge-accumulation';
import { refreshBaselines } from '../baseline/baselines';
import { listProposals } from '../proposal/read-proposals';
import { respondToProposal, type ResponseRequest } from '../proposal/respond-to-proposal';
import { type Clock, ContextError, type Db, type Principal } from '../runtime-types';
import { carWashScenario, maintenanceScenario, singleVisitScenario } from '../synthetic/core-scenarios';
import { coreJudgedAt, prepareCoreFlow } from '../testing/core-flow';
import { type AutomationClient, deliverDue, outboxRule } from './deliver-outbox';
import { FakeAutomation } from './fake-automation';

const url = process.env.CONTEXT_DATABASE_URL;
const s4 = maintenanceScenario;
const user = (subjectRef: string): Principal => ({ userId: subjectRef, source: 'development' });
const code = (error: unknown) => (error instanceof ContextError ? error.code : String(error));
const DAY = 86_400_000;

function clockAt(start: Date) {
  let now = start;
  return { now: () => now, add: (min: number) => { now = new Date(now.getTime() + min * 60_000); } } satisfies Clock & Record<string, unknown>;
}

describe.skipIf(!url)('code review fixes on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function withFlow(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await prepareCoreFlow(tx);
        await work(tx);
        throw new RolledBack();
      });
    } catch (error) {
      if (!(error instanceof RolledBack)) throw error;
    }
  }
  const proposalOf = async (tx: Db, subjectRef: string) =>
    (await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.subjectRef, subjectRef)))[0];
  const responsesOf = async (tx: Db, subjectRef: string) =>
    tx.select().from(schema.proposalResponse).where(eq(schema.proposalResponse.subjectRef, subjectRef));
  const outboxOf = async (tx: Db, subjectRef: string) =>
    tx.select().from(schema.outboxEvent).where(eq(schema.outboxEvent.subjectRef, subjectRef));
  const approve = (commandId: string, extra: Partial<ResponseRequest> = {}): ResponseRequest =>
    ({ commandId, version: 1, response: 'approved', ...extra });
  const askInterval = (commandId: string, intervalDays: number) =>
    approve(commandId, { response: 'approved_modified', modification: { intervalDays } });

  it('#1 a late result does not overwrite an event another worker already delivered, and the batch goes on', async () => {
    await withFlow(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      await respondToProposal(tx, user(s4.subjectRef), (await proposalOf(tx, s4.subjectRef)).proposalId, approve('c1'), clock);
      await respondToProposal(tx, user(singleVisitScenario.subjectRef),
        (await proposalOf(tx, singleVisitScenario.subjectRef)).proposalId, askInterval('c2', 30), clock);
      const client: AutomationClient = {
        async send(event) {
          if (event.payload.userId === s4.subjectRef) {
            // Another worker took the event after the lease and delivered it while this send was still running.
            await tx.update(schema.outboxEvent).set({ status: 'delivered', deliveredAt: clock.now(), attempts: 2,
              nextAttemptAt: null }).where(eq(schema.outboxEvent.eventKey, event.eventKey));
            throw new Error('timeout');
          }
          return { outcome: 'succeeded', routineRef: 'routine-s3', routineVersion: '1' };
        },
      };
      expect(await deliverDue(tx, client, clock)).toHaveLength(2);
      expect((await outboxOf(tx, s4.subjectRef))[0]).toMatchObject({ status: 'delivered', attempts: 2 });
      expect((await outboxOf(tx, singleVisitScenario.subjectRef))[0].status).toBe('delivered');
      expect((await responsesOf(tx, singleVisitScenario.subjectRef))[0].approvalState).toBe('succeeded');
    });
  });

  async function sixSilentTries(tx: Db, clock: ReturnType<typeof clockAt>) {
    const b = new FakeAutomation('silent');
    await deliverDue(tx, b, clock);
    for (const delay of outboxRule.retryDelaysMin) { clock.add(delay); await deliverDue(tx, b, clock); }
  }

  it('#2 after six silent tries the card comes back, and approving again resends the same request (R1)', async () => {
    await withFlow(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const proposal = await proposalOf(tx, s4.subjectRef);
      await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('c1'), clock);
      await sixSilentTries(tx, clock);
      const [dead] = await outboxOf(tx, s4.subjectRef);
      expect(dead.status).toBe('dead');

      const listed = await listProposals(tx, s4.subjectRef, 'proposed', clock.now());
      expect(listed.proposals.map((p) => p.proposalId)).toEqual([proposal.proposalId]);

      const again = await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('c2'), clock);
      expect(again.approval?.state).toBe('pending');
      const events = await outboxOf(tx, s4.subjectRef);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ id: dead.id, eventKey: dead.eventKey, status: 'pending', attempts: 0 });
      // Resending the same commandId gives the same answer instead of a conflict.
      expect((await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('c2'), clock)).responseId)
        .toBe(again.responseId);

      await deliverDue(tx, new FakeAutomation('succeed'), clock);
      expect((await responsesOf(tx, s4.subjectRef)).map((r) => r.approvalState)).toEqual(['succeeded', 'succeeded']);
      expect((await proposalOf(tx, s4.subjectRef)).status).toBe('approved');
      expect(await tx.select().from(schema.accumulationBaseline)
        .where(eq(schema.accumulationBaseline.subjectRef, s4.subjectRef))).toHaveLength(1);
    });
  });

  it('#2 approving again with different content than the unanswered request is a conflict', async () => {
    await withFlow(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const subject = singleVisitScenario.subjectRef;
      const proposal = await proposalOf(tx, subject);
      await respondToProposal(tx, user(subject), proposal.proposalId, askInterval('c1', 30), clock);
      await sixSilentTries(tx, clock);
      await expect(respondToProposal(tx, user(subject), proposal.proposalId, askInterval('c2', 60), clock))
        .rejects.toSatisfy((e) => code(e) === 'CONFLICT');
    });
  });

  it('#7 a late success for a proposal that changed meanwhile does not approve it', async () => {
    await withFlow(async (tx) => {
      const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
      const proposal = await proposalOf(tx, s4.subjectRef);
      await respondToProposal(tx, user(s4.subjectRef), proposal.proposalId, approve('c1'), clock);
      await tx.update(schema.routineProposal).set({ status: 'withdrawn' })
        .where(eq(schema.routineProposal.proposalId, proposal.proposalId));
      await deliverDue(tx, new FakeAutomation('succeed'), clock);
      expect((await responsesOf(tx, s4.subjectRef))[0].approvalState).toBe('conflict');
      expect((await proposalOf(tx, s4.subjectRef)).status).toBe('withdrawn');
      expect(await tx.select().from(schema.accumulationBaseline)
        .where(eq(schema.accumulationBaseline.subjectRef, s4.subjectRef))).toEqual([]);
    });
  });

  async function approvedCarWash(tx: Db) {
    const clock = clockAt(new Date('2026-11-02T09:00:00+09:00'));
    const subject = carWashScenario.subjectRef;
    await respondToProposal(tx, user(subject), (await proposalOf(tx, subject)).proposalId, approve('c1'), clock);
    await deliverDue(tx, new FakeAutomation('succeed'), clock);
    const [baseline] = await tx.select().from(schema.accumulationBaseline)
      .where(eq(schema.accumulationBaseline.subjectRef, subject));
    const visit = async (iso: string) => {
      const arrivedAt = new Date(iso);
      await tx.insert(schema.placeVisit).values({
        id: stableId(`review-visit:${iso}`), subjectRef: subject, dataMode: 'test', placeId: baseline.placeId, arrivedAt,
        timePrecision: 'exact', strength: 'observed', methodVersion: 'test', includesSynthetic: true, createdAt: arrivedAt,
      });
    };
    return { baseline, visit, subject };
  }

  it('#3 three overnight visits in a row reset the baseline to the first of them', async () => {
    await withFlow(async (tx) => {
      const { baseline, visit, subject } = await approvedCarWash(tx);
      for (const day of ['2026-11-01', '2026-11-02', '2026-11-03']) await visit(`${day}T14:00:00+09:00`);
      const [update] = await refreshBaselines(tx, subject, 'test', new Date('2026-11-05T00:00:00+09:00'));
      expect(update.baselineAt.toISOString()).toBe(new Date('2026-11-01T14:00:00+09:00').toISOString());
      expect(update.nextDueAt?.getTime()).toBe(update.baselineAt.getTime() + (baseline.thresholdDays as number) * DAY);
    });
  });

  it('#3 visits chained to the baseline visit within 3 days each are the same bundle, not a new visit', async () => {
    await withFlow(async (tx) => {
      const { baseline, visit, subject } = await approvedCarWash(tx);
      const t = baseline.baselineAt.getTime();
      await visit(new Date(t + 2 * DAY).toISOString());
      await visit(new Date(t + 4.5 * DAY).toISOString());
      expect(await refreshBaselines(tx, subject, 'test', new Date('2026-11-05T00:00:00+09:00'))).toEqual([]);
    });
  });

  it('#6 two maintenance proposals judged at the same time keep their own daily distance pattern', async () => {
    await withFlow(async (tx) => {
      await tx.delete(schema.proposalEvidence).where(eq(schema.proposalEvidence.proposalId,
        (await proposalOf(tx, s4.subjectRef)).proposalId));
      await tx.delete(schema.routineProposal).where(eq(schema.routineProposal.subjectRef, s4.subjectRef));
      const input = await readAccumulationInput(tx, s4.subjectRef, 'test', coreJudgedAt);
      const [shop] = judgeAccumulation(input) as MaintenanceDecision[];
      const otherShop = (await tx.select().from(schema.place).where(eq(schema.place.subjectRef, carWashScenario.subjectRef)))[0];
      const second: MaintenanceDecision = { ...shop, placeId: otherShop.id, dailyKm: 55 };
      const a = await saveAccumulationDecision(tx, s4.subjectRef, 'test', shop, coreJudgedAt, null);
      const b = await saveAccumulationDecision(tx, s4.subjectRef, 'test', second, coreJudgedAt, null);
      expect(a.patternId).not.toBe(b.patternId);
      const [pb] = await tx.select().from(schema.personalPattern).where(and(
        eq(schema.personalPattern.id, b.patternId as string)));
      expect(pb.estimate).toEqual({ kmPerDay: 55 });
    });
  });
});
