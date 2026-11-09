// Which zones the car app should watch. Follows contracts/drafts/context-evidence-ingest (unreviewed draft).
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Clock, Db, Principal } from '../runtime-types';
import { dataModeFor } from './ingest-evidence';

/** Same radius as the synthetic scenarios. */
export const GEOFENCE_RADIUS_M = 150;
/** 🚧 The SDK limit is unknown (not in its source, not measured), so the list is kept short. */
export const MAX_GEOFENCES = 20;

export interface GeofenceList {
  geofences: { geofenceId: string; latitude: number; longitude: number; radiusM: number }[];
}

/** Gives the zones to watch, creating one for each place that has none yet. Registered places come first. */
export async function geofencesFor(db: Db, principal: Principal, dataOrigin: 'emulator_live' | 'vehicle_live', clock: Clock): Promise<GeofenceList> {
  const subjectRef = principal.userId;
  const dataMode = dataModeFor({ dataOrigin }, principal);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`geofences:${subjectRef}:${dataMode}`}, 0))`);
    const places = await tx.select().from(schema.place)
      .where(and(eq(schema.place.subjectRef, subjectRef), eq(schema.place.dataMode, dataMode), isNull(schema.place.usageStoppedAt),
        isNull(schema.place.learningExcludedAt), eq(schema.place.sensitive, false), isNotNull(schema.place.latitude),
        isNotNull(schema.place.longitude)))
      .orderBy(sql`case when ${schema.place.placeSource} = 'registered' then 0 else 1 end`, asc(schema.place.createdAt));
    const watched = places.filter((p) => p.latitude !== 0 || p.longitude !== 0).slice(0, MAX_GEOFENCES);
    const existing = await tx.select().from(schema.geofence)
      .where(and(eq(schema.geofence.subjectRef, subjectRef), eq(schema.geofence.dataMode, dataMode), isNull(schema.geofence.removedAt)));
    const byPlace = new Map(existing.map((g) => [g.placeId, g]));
    const geofences: GeofenceList['geofences'] = [];
    for (const place of watched) {
      let geofence = byPlace.get(place.id);
      if (!geofence) {
        [geofence] = await tx.insert(schema.geofence).values({
          id: randomUUID(), subjectRef, dataMode, dataOrigin, placeId: place.id, latitude: place.latitude as number,
          longitude: place.longitude as number, radiusM: GEOFENCE_RADIUS_M, requestedAt: clock.now(),
        }).returning();
      }
      geofences.push({ geofenceId: geofence.id, latitude: geofence.latitude, longitude: geofence.longitude, radiusM: geofence.radiusM });
    }
    return { geofences };
  });
}
