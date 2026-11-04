import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import type { CommuteScenarioRows } from './commute-scenario';

/** Inserts scenario rows in one transaction. Rows with existing IDs are skipped, so reloading is safe. */
export async function loadScenario(db: NodePgDatabase<typeof schema>, rows: CommuteScenarioRows) {
  await db.transaction(async (tx) => {
    await tx.insert(schema.place).values(rows.places).onConflictDoNothing();
    await tx.insert(schema.geofence).values(rows.geofences).onConflictDoNothing();
    await tx.insert(schema.evidence).values(rows.evidence).onConflictDoNothing();
    await tx.insert(schema.placeListItem).values(rows.placeListItems).onConflictDoNothing();
    await tx.insert(schema.visitObservation).values(rows.visitObservations).onConflictDoNothing();
  });
}
