// Visit judgment on a real local database. Every test runs in a transaction that is rolled back.
// Skipped when CONTEXT_DATABASE_URL is not set (CI and `pnpm check` have no database).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { stableId } from '../ids';
import type { Db } from '../runtime-types';
import { buildCancelledRouteScenario, buildCarWashScenario, carWashScenario } from '../synthetic/core-scenarios';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from '../testing/clear-subjects';
import { runVisitJudgment } from './visit-store';

const url = process.env.CONTEXT_DATABASE_URL;
const now = new Date('2026-11-02T00:00:00+09:00');
const s = carWashScenario;

describe.skipIf(!url)('visit judgment on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function inRolledBackTransaction(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, [s.subjectRef, 'synthetic-user-06']);
        await loadScenario(tx, buildCarWashScenario());
        await loadScenario(tx, buildCancelledRouteScenario());
        await work(tx);
        throw new RolledBack();
      });
    } catch (error) {
      if (!(error instanceof RolledBack)) throw error;
    }
  }
  const visitCount = async (tx: Db, subjectRef: string) => (await tx.select({ n: count() }).from(schema.placeVisit)
    .where(eq(schema.placeVisit.subjectRef, subjectRef)))[0].n;

  it('stores S2 visits once, even when judged again', async () => {
    await inRolledBackTransaction(async (tx) => {
      const first = await runVisitJudgment(tx, s.subjectRef, 'test', now);
      const again = await runVisitJudgment(tx, s.subjectRef, 'test', new Date(now.getTime() + 86_400_000));
      expect(again.map((v) => v.id)).toEqual(first.map((v) => v.id));
      expect(await visitCount(tx, s.subjectRef)).toBe(4);
      // Creation time stays the first judgment time.
      const rows = await tx.select().from(schema.placeVisit).where(eq(schema.placeVisit.subjectRef, s.subjectRef));
      expect(rows.every((r) => r.createdAt.getTime() === now.getTime())).toBe(true);
    });
  });

  it('S6 stores no visit', async () => {
    await inRolledBackTransaction(async (tx) => {
      expect(await runVisitJudgment(tx, 'synthetic-user-06', 'test', now)).toEqual([]);
      expect(await visitCount(tx, 'synthetic-user-06')).toBe(0);
    });
  });

  it('a later exit updates the same visit instead of creating a new one', async () => {
    await inRolledBackTransaction(async (tx) => {
      const before = await runVisitJudgment(tx, s.subjectRef, 'test', now);
      const last = before[before.length - 1];
      // The last exit arrives late: move it 40 minutes later (still the same stay).
      const exitLink = last.evidence.find((e) => e.role === 'departure')!;
      const later = new Date(last.departedAt!.getTime() + 40 * 60_000);
      await tx.update(schema.evidence).set({ observedAt: later }).where(eq(schema.evidence.id, exitLink.evidenceId));
      const after = await runVisitJudgment(tx, s.subjectRef, 'test', now);
      expect(after.map((v) => v.id)).toEqual(before.map((v) => v.id));
      const [row] = await tx.select().from(schema.placeVisit).where(eq(schema.placeVisit.id, last.id));
      expect(row.departedAt?.getTime()).toBe(later.getTime());
      expect(row.placeId).toBe(stableId(`${s.ref}:place:${s.place.key}`));
    });
  });
});
