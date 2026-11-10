// Loads every synthetic scenario of the track A core design (S1 commute, S2, S3, S4, S6) into the local database.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/synthetic/load-scenarios.js
import { createDatabase } from '../index';
import { buildCommuteScenario, commuteScenario } from './commute-scenario';
import { buildCoreScenarios } from './core-scenarios';
import { loadScenario } from './load';

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const resource = createDatabase(url);
  try {
    for (const { ref, rows } of [{ ref: commuteScenario.ref, rows: buildCommuteScenario() }, ...buildCoreScenarios()]) {
      await loadScenario(resource.db, rows);
      console.info(`Loaded ${ref}: ${rows.places.length} places, ${rows.geofences.length} geofences, `
        + `${rows.evidence.length} evidence, ${rows.visitObservations.length} zone events, `
        + `${rows.destinationObservations.length} navigation intents, ${rows.vehicleStateReadings.length} odometer readings`);
    }
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Failed to load scenarios');
  process.exitCode = 1;
});
