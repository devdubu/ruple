// Scenarios → visit judgment → S4 answer → accumulation judgment on a real local database (rolled back).
// Skipped when CONTEXT_DATABASE_URL is not set (CI and `pnpm check` have no database).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import type { Db } from '../runtime-types';
import { listProposals } from '../proposal/read-proposals';
import { seoulTime } from '../synthetic/commute-scenario';
import {
  buildCoreScenarios, buildMaintenanceAnswer, carWashScenario, maintenanceScenario, singleVisitScenario,
} from '../synthetic/core-scenarios';
import { stableId } from '../ids';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from '../testing/clear-subjects';
import { runVisitJudgment, visitIdFor } from '../visit/visit-store';
import { expectShape } from '../testing/draft-contracts';
import { runAccumulationJudgment } from './accumulation-store';

const url = process.env.CONTEXT_DATABASE_URL;
const now = new Date('2026-11-02T00:00:00+09:00');
const subjects = [carWashScenario.subjectRef, singleVisitScenario.subjectRef, maintenanceScenario.subjectRef];

describe.skipIf(!url)('accumulation judgment on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function inRolledBackTransaction(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, subjects);
        for (const { rows } of buildCoreScenarios()) await loadScenario(tx, rows);
        for (const subject of subjects) await runVisitJudgment(tx, subject, 'test', now);
        const s = maintenanceScenario;
        await loadScenario(tx, buildMaintenanceAnswer(visitIdFor(s.subjectRef, 'test', {
          placeId: stableId(`${s.ref}:place:${s.place.key}`), arrivedAt: seoulTime(s.visit.date, s.visit.enter) })));
        await work(tx);
        throw new RolledBack();
      });
    } catch (error) {
      if (!(error instanceof RolledBack)) throw error;
    }
  }

  it('makes the expected card for S2, S3 and S4, once', async () => {
    await inRolledBackTransaction(async (tx) => {
      const modes = [];
      for (const subject of subjects) {
        const first = await runAccumulationJudgment(tx, subject, 'test', now);
        const again = await runAccumulationJudgment(tx, subject, 'test', now);
        expect(again.every((r) => !r.proposalCreated)).toBe(true);
        modes.push(first.map((r) => `${r.decision.routineKind}/${r.decision.mode}`));
      }
      expect(modes).toEqual([['accumulation/propose'], ['accumulation/ask'], ['maintenance/propose']]);

      const [s4] = await tx.select().from(schema.routineProposal)
        .where(eq(schema.routineProposal.subjectRef, maintenanceScenario.subjectRef));
      expect(s4).toMatchObject({ proposalType: 'state', stateTarget: 'engine_oil', explanationSource: 'template' });
      expect((s4.estimatedCondition as { nextDueAt: string }).nextDueAt)
        .toBe(new Date('2027-05-09T10:20:00+09:00').toISOString());
      // The answer and the visit are primary evidence; odometer readings support them.
      const links = await tx.select().from(schema.proposalEvidence)
        .where(and(eq(schema.proposalEvidence.proposalId, s4.proposalId), eq(schema.proposalEvidence.version, 1)));
      expect(links.filter((l) => l.role === 'primary').length).toBeGreaterThanOrEqual(2);
      expect(links.some((l) => l.role === 'supporting')).toBe(true);
    });
  });

  it('lists the new cards in the shape of the query contract draft', async () => {
    await inRolledBackTransaction(async (tx) => {
      const listed = [];
      for (const subject of subjects) {
        await runAccumulationJudgment(tx, subject, 'test', now);
        const list = await listProposals(tx, subject, 'proposed', now);
        expectShape('context-routine-proposal', 'proposalList', list);
        listed.push(...list.proposals.map((p) => `${p.routineKind}/${p.mode}`));
      }
      expect(listed).toEqual(['accumulation/propose', 'accumulation/ask', 'maintenance/propose']);
    });
  });
});
