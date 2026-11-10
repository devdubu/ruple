// Test helper: checks values against the draft contracts (contracts/drafts/*), as producer checks.
// Excluded from the build (tsconfig.build.json).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import { expect } from 'vitest';

const drafts = [
  'context-evidence-ingest', 'context-routine-proposal', 'context-proposal-response', 'context-baseline-updated',
  'context-routine-approval-request', 'context-routine-reaction', 'context-learned-places',
  'context-evidence-context', 'context-place-options', 'context-commute-briefing', 'context-place-search', 'context-place-check',
] as const;
type Draft = (typeof drafts)[number];

const read = (id: string, file: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `contracts/drafts/${id}/${file}`), 'utf8'));

const ajv = new Ajv2020({ allErrors: true });
const schemaIds = new Map<string, string>();
for (const id of drafts) {
  const schema = read(id, 'schema.json');
  ajv.addSchema(schema);
  schemaIds.set(id, schema.$id);
}

export const draftExamples = (id: Draft) => read(id, 'examples.json');

/** Fails the test when the value does not match `$defs/<def>` of the draft (any version), or the whole schema. */
export function expectShape(contract: Draft, def: string | null, value: unknown) {
  const id = schemaIds.get(contract);
  const check = ajv.getSchema(def ? `${id}#/$defs/${def}` : `${id}`);
  if (!check) throw new Error(`missing schema ${contract}#${def}`);
  expect(check(value), JSON.stringify(check.errors)).toBe(true);
}
