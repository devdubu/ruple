// Writes the SQL used by Share/track-a-db-docker: the schema from the migrations, and synthetic rows only.
// Rows are built inside a transaction that is rolled back, so the local database stays as it was.
// Run on request: CONTEXT_EXPORT_DOCKER_SQL=1 CONTEXT_DATABASE_URL=<runtime URL> vitest run <this file>
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { runCommuteJudgment } from '../commute/commute-store';
import { createDatabase } from '../index';
import type { Db } from '../runtime-types';
import { buildCommuteScenario, commuteScenario } from '../synthetic/commute-scenario';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from './clear-subjects';
import { coreJudgedAt, coreSubjects, prepareCoreFlow } from './core-flow';

const url = process.env.CONTEXT_DATABASE_URL;
const enabled = Boolean(url && process.env.CONTEXT_EXPORT_DOCKER_SQL);
const out = (file: string) => resolve(process.cwd(), 'Share/track-a-db-docker/initdb', file);
const MIGRATIONS = resolve(process.cwd(), 'packages/context/server/db/migrations');

const subjects = [commuteScenario.subjectRef, ...coreSubjects];
const inSubjects = `(${subjects.map((s) => `'${s}'`).join(', ')})`;
const owned = `t.subject_ref IN ${inSubjects}`;
const ofEvidence = `t.evidence_id IN (SELECT id FROM app.evidence WHERE subject_ref IN ${inSubjects})`;

// Parents before children, so the file can be loaded in order.
const tables: [string, string][] = [
  ['place', owned], ['geofence', owned], ['evidence', owned], ['evidence_ingest_event', owned],
  ['place_list_item', ofEvidence], ['visit_observation', ofEvidence], ['destination_observation', ofEvidence],
  ['vehicle_state_reading', ofEvidence], ['place_visit', owned], ['user_declaration', ofEvidence], ['user_feedback', ofEvidence],
  ['place_visit_evidence', `t.visit_id IN (SELECT id FROM app.place_visit WHERE subject_ref IN ${inSubjects})`],
  ['personal_pattern', owned], ['pattern_evidence', `t.pattern_id IN (SELECT id FROM app.personal_pattern WHERE subject_ref IN ${inSubjects})`],
  ['routine_proposal', owned],
  ['proposal_evidence', `t.proposal_id IN (SELECT proposal_id FROM app.routine_proposal WHERE subject_ref IN ${inSubjects})`],
  ['proposal_response', owned], ['routine_tuning', owned], ['accumulation_baseline', owned], ['outbox_event', owned],
];

function schemaSql() {
  const journal = JSON.parse(readFileSync(resolve(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  const parts = journal.entries.map(({ tag }) => `-- ${tag}\n${readFileSync(resolve(MIGRATIONS, `${tag}.sql`), 'utf8').trim()}`);
  return ['-- Generated from packages/context/server/db/migrations. Do not edit.', 'CREATE SCHEMA IF NOT EXISTS app;', ...parts].join('\n\n') + '\n';
}

async function rows<T>(tx: Db, query: string) {
  return (await tx.execute(sql.raw(query))).rows as T[];
}

async function insertsFor(tx: Db, table: string, filter: string) {
  const columns = await rows<{ column_name: string }>(tx, `SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'app' AND table_name = '${table}' ORDER BY ordinal_position`);
  const names = columns.map((c) => `"${c.column_name}"`);
  const values = names.map((name) => `quote_nullable(t.${name})`).join(` || ', ' || `);
  const lines = await rows<{ line: string }>(tx, `SELECT 'INSERT INTO app.${table} (${names.join(', ').replaceAll("'", "''")}) VALUES (' || ${values} || ');' AS line
    FROM app.${table} t WHERE ${filter} ORDER BY t::text`);
  return lines.map((l) => l.line);
}

describe.skipIf(!enabled)('docker SQL export', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}

  it('writes the schema and synthetic rows', async () => {
    writeFileSync(out('01-schema.sql'), schemaSql());
    try {
      await resource.db.transaction(async (tx) => {
        await prepareCoreFlow(tx);
        await loadScenario(tx, buildCommuteScenario());
        await runCommuteJudgment(tx, commuteScenario.subjectRef, 'test', coreJudgedAt);
        await tx.execute(sql.raw("SET LOCAL timezone = 'UTC'"));

        const origins = await rows<{ data_mode: string; data_origin: string }>(tx,
          `SELECT DISTINCT data_mode, data_origin FROM app.evidence WHERE subject_ref IN ${inSubjects}`);
        expect(origins).toEqual([{ data_mode: 'test', data_origin: 'synthetic_seed' }]);

        const sections: string[] = ['-- Synthetic data only (scenarios S1, S2, S3, S4). Generated; do not edit.'];
        const counts: Record<string, number> = {};
        for (const [table, filter] of tables) {
          const inserts = await insertsFor(tx, table, filter);
          counts[table] = inserts.length;
          if (inserts.length) sections.push(`-- ${table}`, ...inserts);
        }
        expect(counts.routine_proposal).toBeGreaterThan(0);
        expect(counts.place_visit).toBeGreaterThan(0);
        const dump = `${sections.join('\n')}\n`;
        writeFileSync(out('02-synthetic-data.sql'), dump);

        // The file must load on its own, parents before children.
        await clearSubjects(tx, subjects);
        await tx.execute(sql.raw(dump));
        for (const [table, filter] of tables) {
          const [{ n }] = await rows<{ n: number }>(tx, `SELECT count(*)::int AS n FROM app.${table} t WHERE ${filter}`);
          expect(n, table).toBe(counts[table]);
        }
        console.info(JSON.stringify(counts));
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  });
});
