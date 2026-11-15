// Grades the judgments on the realistic synthetic history and leaves the database as it was.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/quality/run-quality-report.js [--seeds 10] [--first 1]
// Tune on one range of seeds and confirm on another (--first 31), so the rule is not fitted to the users it is graded on.
import { createDatabase } from '../index';
import { qualityReport, type PersonaReport } from './quality-report';

class RolledBack extends Error {}

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const index = process.argv.indexOf('--seeds');
  const seeds = index >= 0 ? Number(process.argv[index + 1]) : 10;
  const firstIndex = process.argv.indexOf('--first');
  const firstSeed = firstIndex >= 0 ? Number(process.argv[firstIndex + 1]) : 1;
  const resource = createDatabase(url);
  let reports: PersonaReport[] = [];
  try {
    await resource.db.transaction(async (tx) => {
      reports = await qualityReport(tx, seeds, firstSeed);
      throw new RolledBack();
    });
  } catch (error) {
    if (!(error instanceof RolledBack)) throw error;
  } finally {
    await resource.close();
  }
  for (const r of reports) {
    const { firmRoutines, hit, softened, missed, overAsserted, falseFirm, falseAsk, weekdayMisses } = r.score;
    console.info(JSON.stringify({ persona: r.persona, users: r.users, firmRoutines, hit, softened, missed, overAsserted, falseFirm, falseAsk, weekdayMisses,
      passByVisits: r.passByVisits,
      medianDepartureErrorMin: r.medianDepartureErrorMin, medianDueErrorDays: r.medianDueErrorDays }));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Quality report failed');
  process.exitCode = 1;
});
