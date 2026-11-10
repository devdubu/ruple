import * as schema from '../db/schema';
import type { Db } from '../runtime-types';

/** Rows of one synthetic scenario, in insert order. Empty lists are allowed. */
export interface ScenarioRows {
  places: (typeof schema.place.$inferInsert)[];
  geofences: (typeof schema.geofence.$inferInsert)[];
  evidence: (typeof schema.evidence.$inferInsert)[];
  placeListItems: (typeof schema.placeListItem.$inferInsert)[];
  visitObservations: (typeof schema.visitObservation.$inferInsert)[];
  destinationObservations: (typeof schema.destinationObservation.$inferInsert)[];
  vehicleStateReadings: (typeof schema.vehicleStateReading.$inferInsert)[];
  userDeclarations: (typeof schema.userDeclaration.$inferInsert)[];
}

export function emptyRows(): ScenarioRows {
  return {
    places: [], geofences: [], evidence: [], placeListItems: [], visitObservations: [],
    destinationObservations: [], vehicleStateReadings: [], userDeclarations: [],
  };
}

/** Inserts scenario rows in one transaction. Rows with existing IDs are skipped, so reloading is safe. */
export async function loadScenario(db: Db, rows: ScenarioRows) {
  await db.transaction(async (tx) => {
    if (rows.places.length) await tx.insert(schema.place).values(rows.places).onConflictDoNothing();
    if (rows.geofences.length) await tx.insert(schema.geofence).values(rows.geofences).onConflictDoNothing();
    if (rows.evidence.length) await tx.insert(schema.evidence).values(rows.evidence).onConflictDoNothing();
    if (rows.placeListItems.length) await tx.insert(schema.placeListItem).values(rows.placeListItems).onConflictDoNothing();
    if (rows.visitObservations.length) {
      await tx.insert(schema.visitObservation).values(rows.visitObservations).onConflictDoNothing();
    }
    if (rows.destinationObservations.length) {
      await tx.insert(schema.destinationObservation).values(rows.destinationObservations).onConflictDoNothing();
    }
    if (rows.vehicleStateReadings.length) {
      await tx.insert(schema.vehicleStateReading).values(rows.vehicleStateReadings).onConflictDoNothing();
    }
    if (rows.userDeclarations.length) {
      await tx.insert(schema.userDeclaration).values(rows.userDeclarations).onConflictDoNothing();
    }
  });
}
