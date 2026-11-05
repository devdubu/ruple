// Test helper: checks values against the draft contracts (contracts/drafts/*), as producer checks.
// Excluded from the build (tsconfig.build.json).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import { expect } from 'vitest';

const drafts = ['context-evidence-ingest', 'context-routine-proposal', 'context-proposal-response'] as const;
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

/** Fails the test when the value does not match `$defs/<def>` of the draft (any version). */
export function expectShape(contract: Draft, def: string, value: unknown) {
  const check = ajv.getSchema(`${schemaIds.get(contract)}#/$defs/${def}`);
  if (!check) throw new Error(`missing schema ${contract}#${def}`);
  expect(check(value), JSON.stringify(check.errors)).toBe(true);
}
