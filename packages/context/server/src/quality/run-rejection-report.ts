// Compares the old and current rules for a rejected commute on simulated users. Needs no database.
// Usage: node packages/context/server/dist/quality/run-rejection-report.js [--users 200] [--first 1]
import { rejectionReport } from './rejection';

const arg = (name: string, fallback: number) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? Number(process.argv[index + 1]) : fallback;
};

for (const row of rejectionReport(arg('--users', 200), arg('--first', 1))) console.info(JSON.stringify(row));
