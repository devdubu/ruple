// Runs accumulation and maintenance judgment against the local track A database. Run after visit judgment.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/accumulation/run-accumulation-judgment.js \
//        [--now 2026-11-02T00:00:00+09:00] [--subject synthetic-user-02]
// Without --subject every test-mode subject that has evidence is judged. `--now` is the injected clock.
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { runAccumulationJudgment } from './accumulation-store';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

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
    for (const subjectRef of subjects) {
      const results = await runAccumulationJudgment(db, subjectRef, 'test', now);
      console.info(`${subjectRef}: ${results.length} proposals`);
      for (const r of results) {
        console.info(`  [${r.decision.routineKind}/${r.decision.mode}] ${r.decision.placeName}`
          + `${r.proposalCreated ? '' : ' (already saved)'}\n    ${r.explanation}`);
      }
    }
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Accumulation judgment failed');
  process.exitCode = 1;
});
