// Writes one user's track A and track B flow side by side as Markdown.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> [CONTEXT_AUTOMATION_URL=http://127.0.0.1:3002] [CONTEXT_SERVICE_TOKEN=...]
//   node packages/context/server/dist/trace/trace-subject.js <user> [output file]
// Without CONTEXT_AUTOMATION_URL only track A is read. The default output goes under local-artifacts/, which Git ignores,
// because a real user's places may appear in it.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createDatabase } from '../index';
import { readAutomationSide } from './automation-reader';
import { compareSides, readContextSide, renderTrace } from './subject-trace';

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const [subjectRef, outputArg] = process.argv.slice(2);
  if (!subjectRef) throw new Error('Give the user, for example showcase-user-01');
  const automationUrl = process.env.CONTEXT_AUTOMATION_URL;
  const resource = createDatabase(url);
  try {
    const a = await readContextSide(resource.db, subjectRef);
    const b = automationUrl
      ? await readAutomationSide(automationUrl, fetch, process.env.CONTEXT_SERVICE_TOKEN || undefined)
      : { reachable: false as const, reason: 'CONTEXT_AUTOMATION_URL 없음' };
    const findings = compareSides(a, b);
    const now = new Date();
    const output = outputArg ?? path.join('local-artifacts', 'trace', `${subjectRef}-${now.toISOString().replace(/[:.]/g, '-')}.md`);
    mkdirSync(path.dirname(output), { recursive: true });
    writeFileSync(output, renderTrace(a, b, findings, now));
    const mismatches = findings.filter((f) => f.level === 'mismatch').length;
    console.info(`Wrote ${output}: ${a.proposals.length} proposals, ${mismatches} mismatches${b.reachable ? '' : ', track B not read'}`);
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Failed to write the trace');
  process.exitCode = 1;
});
