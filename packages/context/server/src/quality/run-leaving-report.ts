// "When you leave home" on the realistic history: switch off against on, and how well the window held. Needs no database.
// Usage: node packages/context/server/dist/quality/run-leaving-report.js [--users 90] [--first 1]
//        node packages/context/server/dist/quality/run-leaving-report.js --case flexible 7   (one user, by eye)
import type { Persona } from '../synthetic/realistic-history';
import { leavingCase, leavingReport } from './leaving';

const arg = (name: string, fallback: number) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? Number(process.argv[index + 1]) : fallback;
};

const caseIndex = process.argv.indexOf('--case');
if (caseIndex >= 0) {
  console.info(JSON.stringify(leavingCase(process.argv[caseIndex + 1] as Persona, Number(process.argv[caseIndex + 2] ?? 1)), null, 2));
} else {
  for (const row of leavingReport(arg('--users', 90), arg('--first', 1))) console.info(JSON.stringify(row));
}
