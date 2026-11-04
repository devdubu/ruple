// Runs the commute judgment for one subject against the local track A database.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/commute/run-commute-judgment.js \
//        [--now 2026-11-02T00:00:00+09:00] [--subject synthetic-user-01]
// `--now` is the injected clock; the default matches the synthetic scenario's judgment time.
import { createDatabase } from '../index';
import { readCommuteInput, saveCommuteDecision } from './commute-store';
import { judgeCommute } from './judge-commute';

function arg(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const now = new Date(arg('now', '2026-11-02T00:00:00+09:00'));
  if (Number.isNaN(now.getTime())) throw new Error('--now must be an ISO date-time');
  const subjectRef = arg('subject', 'synthetic-user-01');

  const resource = createDatabase(url);
  try {
    const input = await readCommuteInput(resource.db, subjectRef, 'test', now);
    const decision = judgeCommute(input);
    const saved = await saveCommuteDecision(resource.db, subjectRef, 'test', decision);
    const { days, evidenceIds, ...summary } = decision;
    console.info(JSON.stringify({ ...summary, dayCount: days.length, evidenceCount: evidenceIds.length, saved }, null, 2));
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Commute judgment failed');
  process.exitCode = 1;
});
