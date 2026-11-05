// Local run of scenarios S5 and S7 with the fake track B: approve S4's maintenance card, deliver it, then load the
// shop revisit, judge it, record the answer, reset the baseline and deliver that too. Writes to the local database.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/outbox/run-approval-demo.js \
//        [--fake-b succeed|fail|conflict|silent]
// Run after load-scenarios, run-visit-judgment, load-scenario-answers and run-accumulation-judgment.
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { stableId } from '../ids';
import { refreshBaselines } from '../baseline/baselines';
import { respondToProposal } from '../proposal/respond-to-proposal';
import { seoulTime } from '../synthetic/commute-scenario';
import { buildMaintenanceAnswer, buildMaintenanceRevisit, maintenanceScenario } from '../synthetic/core-scenarios';
import { loadScenario } from '../synthetic/load';
import { runVisitJudgment, visitIdFor } from '../visit/visit-store';
import { deliverDue } from './deliver-outbox';
import { FakeAutomation, type FakeBehavior } from './fake-automation';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const seoul = (d: Date | null | undefined) =>
  (d ? new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ') : '-');

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const behavior = (arg('fake-b') ?? 'succeed') as FakeBehavior;
  if (!['succeed', 'fail', 'conflict', 'silent'].includes(behavior)) throw new Error('--fake-b must be succeed, fail, conflict or silent');
  const s = maintenanceScenario;
  const subjectRef = s.subjectRef;
  const resource = createDatabase(url);
  try {
    const db = resource.db;
    const approvedAt = new Date('2026-11-02T09:00:00+09:00');
    const [proposal] = await db.select().from(schema.routineProposal)
      .where(and(eq(schema.routineProposal.subjectRef, subjectRef), eq(schema.routineProposal.routineKind, 'maintenance')));
    if (!proposal) throw new Error('The S4 maintenance proposal is missing; run the earlier steps first');

    // S5: the user approves; the request waits in the outbox until the worker delivers it.
    const response = await respondToProposal(db, { userId: subjectRef, source: 'development' }, proposal.proposalId,
      { commandId: `demo-approve-${proposal.proposalId}`, version: proposal.version, response: 'approved' },
      { now: () => approvedAt });
    console.info(`S5 approval recorded: ${response.approval?.state}`);
    const b = new FakeAutomation(behavior);
    const delivered = await deliverDue(db, b, { now: () => approvedAt });
    const [after] = await db.select().from(schema.proposalResponse).where(eq(schema.proposalResponse.id, response.responseId));
    console.info(`S5 fake track B (${behavior}): ${delivered.map((d) => d.outcome).join(', ') || 'nothing due'} → `
      + `approval ${after.approvalState}${after.approvalDetail ? ` ${JSON.stringify(after.approvalDetail)}` : ''}`);

    const [baseline] = await db.select().from(schema.accumulationBaseline)
      .where(eq(schema.accumulationBaseline.subjectRef, subjectRef));
    if (!baseline) {
      console.info('No baseline: the routine was not registered, so S7 is skipped');
      return;
    }
    console.info(`  baseline: ${seoul(baseline.baselineAt)}, ${baseline.baselineOdometerKm} km, next ${seoul(baseline.nextDueAt)}`);

    // S7: shop revisit on 11/10, judged on 11/11, answered "engine oil".
    const judgedAt = new Date(s.revisitJudgedAt);
    await loadScenario(db, buildMaintenanceRevisit());
    await runVisitJudgment(db, subjectRef, 'test', judgedAt);
    const revisitId = visitIdFor(subjectRef, 'test', {
      placeId: stableId(`${s.ref}:place:${s.place.key}`), arrivedAt: seoulTime(s.revisit.date, s.revisit.enter) });
    const beforeAnswer = await refreshBaselines(db, subjectRef, 'test', judgedAt);
    console.info(`S7 revisit without an answer: ${beforeAnswer.length} baseline updates`);
    await loadScenario(db, buildMaintenanceAnswer(revisitId, 'revisit'));
    const updates = await refreshBaselines(db, subjectRef, 'test', judgedAt);
    for (const u of updates) {
      console.info(`S7 after the "engine oil" answer: baseline ${seoul(u.baselineAt)}, ${u.baselineOdometerKm} km, `
        + `next ${seoul(u.nextDueAt)}`);
    }
    b.behavior = 'succeed';
    const sent = await deliverDue(db, b, { now: () => judgedAt });
    console.info(`S7 baseline_updated delivered: ${sent.map((d) => `${d.eventType} ${d.outcome}`).join(', ') || 'nothing due'}`);
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Approval demo failed');
  process.exitCode = 1;
});
