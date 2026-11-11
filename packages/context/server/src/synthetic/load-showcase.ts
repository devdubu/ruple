// Loads the showcase user into the local track A database and judges it, so every 추천 card kind has data.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/synthetic/load-showcase.js
// Then run the app with DEV_USER_ID=showcase-user-01. Safe to repeat: rows with existing IDs are skipped.
// The vehicle values are stamped with the real clock, so they read as current only on the day they are loaded.
import { createDatabase } from '../index';
import { judgeSubject } from '../jobs/judgment-job';
import { runVisitJudgment } from '../visit/visit-store';
import { loadScenario } from './load';
import { buildShowcaseAnswer, buildShowcaseScenario, buildShowcaseVehicleNow, showcaseScenario } from './showcase-scenario';

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const s = showcaseScenario;
  const judgedAt = new Date(s.judgedAt);
  const resource = createDatabase(url);
  try {
    const rows = buildShowcaseScenario();
    await loadScenario(resource.db, rows);
    await loadScenario(resource.db, buildShowcaseVehicleNow(new Date()));
    const visits = await runVisitJudgment(resource.db, s.subjectRef, 'test', judgedAt);
    await loadScenario(resource.db, buildShowcaseAnswer());
    if (!(await judgeSubject(resource.db, s.subjectRef, 'test', judgedAt))) throw new Error('Another judgment holds this subject');
    console.info(`Loaded ${s.ref}: ${rows.evidence.length} evidence, ${visits.length} visits judged at ${judgedAt.toISOString()}`);
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Failed to load the showcase user');
  process.exitCode = 1;
});
