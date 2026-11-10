// Runs visit judgment against the local track A database (decision V3: whole history each time, safe to repeat).
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/visit/run-visit-judgment.js \
//        [--now 2026-11-02T00:00:00+09:00] [--subject synthetic-user-02]
// Without --subject every test-mode subject that has evidence is judged. `--now` is the injected clock.
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { runVisitJudgment } from './visit-store';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const seoul = (d: Date | null) => (d ? new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ') : '-');

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const now = new Date(arg('now') ?? '2026-11-02T00:00:00+09:00');
  if (Number.isNaN(now.getTime())) throw new Error('--now must be an ISO date-time');

  const resource = createDatabase(url);
  try {
    const db = resource.db;
    const only = arg('subject');
    const subjects = only ? [only] : (await db.selectDistinct({ subjectRef: schema.evidence.subjectRef })
      .from(schema.evidence).where(eq(schema.evidence.dataMode, 'test'))).map((r) => r.subjectRef).sort();
    const names = new Map((await db.select({ id: schema.place.id, name: schema.place.name }).from(schema.place))
      .map((p) => [p.id, p.name]));
    for (const subjectRef of subjects) {
      const visits = await runVisitJudgment(db, subjectRef, 'test', now);
      const byPlace = new Map<string, typeof visits>();
      for (const v of visits) byPlace.set(v.placeId, [...(byPlace.get(v.placeId) ?? []), v]);
      console.info(`${subjectRef}: ${visits.length} visits`);
      for (const [placeId, list] of byPlace) {
        const certain = list.filter((v) => v.strength === 'certain').length;
        const last = list[list.length - 1];
        console.info(`  ${names.get(placeId) ?? placeId}: ${list.length} visits (certain ${certain}), `
          + `last ${seoul(last.arrivedAt)} → ${seoul(last.departedAt)}`);
      }
    }
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Visit judgment failed');
  process.exitCode = 1;
});
