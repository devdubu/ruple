// Loads scenario answers that point at judged visits (S4 "engine oil"). Run after run-visit-judgment.
// Usage: CONTEXT_DATABASE_URL=<runtime URL> node packages/context/server/dist/synthetic/load-scenario-answers.js
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { stableId } from '../ids';
import { createDatabase } from '../index';
import { visitIdFor } from '../visit/visit-store';
import { seoulTime } from './commute-scenario';
import { buildMaintenanceAnswer, maintenanceScenario } from './core-scenarios';
import { loadScenario } from './load';

async function main() {
  const url = process.env.CONTEXT_DATABASE_URL;
  if (!url) throw new Error('CONTEXT_DATABASE_URL is required');
  const resource = createDatabase(url);
  try {
    const s = maintenanceScenario;
    const visitId = visitIdFor(s.subjectRef, 'test', {
      placeId: stableId(`${s.ref}:place:${s.place.key}`), arrivedAt: seoulTime(s.visit.date, s.visit.enter),
    });
    const [visit] = await resource.db.select({ id: schema.placeVisit.id }).from(schema.placeVisit)
      .where(eq(schema.placeVisit.id, visitId));
    if (!visit) throw new Error('The S4 shop visit is missing; run visit judgment first');
    await loadScenario(resource.db, buildMaintenanceAnswer(visitId));
    console.info(`Loaded S4 maintenance answer (${s.maintenanceAnswer}) for visit ${visitId}`);
  } finally {
    await resource.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Failed to load scenario answers');
  process.exitCode = 1;
});
