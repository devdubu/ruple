// Loads the synthetic commute scenario into the local track A database.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/synthetic/load-commute-scenario.js
import { createDatabase } from '../index';
import { buildCommuteScenario } from './commute-scenario';
import { loadScenario } from './load';

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const resource = createDatabase(url);
  try {
    const rows = buildCommuteScenario();
    await loadScenario(resource.db, rows);
    console.info(`Loaded commute scenario: ${rows.places.length} places, ${rows.geofences.length} geofences, `
      + `${rows.evidence.length} evidence, ${rows.placeListItems.length} list items, ${rows.visitObservations.length} visits`);
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Failed to load scenario');
  process.exitCode = 1;
});
