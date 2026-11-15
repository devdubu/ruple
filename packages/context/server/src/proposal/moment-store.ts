// Reads what the moment rules need (moment.ts): the car's latest gear and the places visited just now.
import { and, desc, eq, gte, isNotNull, lte, or, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from '../runtime-types';
import { momentRule, motionOf, type MomentContext, type Motion, type Surface } from './moment';

/**
 * The latest gear the vehicle reported. A failed read carries no value and says nothing about the gear, so it
 * neither replaces the last real one nor counts as a confirmation. A gear no longer being confirmed is not trusted to
 * mean parked (the collector may have stopped and the car moved off), but an old "moving" still hides the cards:
 * staleness must never make a moving car look safe to show to.
 */
export async function readMotion(db: Db, subjectRef: string, vehicleRef: string | undefined, now: Date): Promise<Motion> {
  // node-postgres returns a raw timestamptz as text; new Date() reads it.
  const at = sql<string>`coalesce(${schema.evidence.observedAt}, ${schema.evidence.receivedAt})`;
  const [latest] = await db.select({ value: schema.vehicleStateReading.valueText, at, confirmedAt: schema.evidence.lastConfirmedAt })
    .from(schema.evidence)
    .innerJoin(schema.vehicleStateReading, eq(schema.vehicleStateReading.evidenceId, schema.evidence.id))
    .where(and(eq(schema.evidence.subjectRef, subjectRef), eq(schema.evidence.kind, 'vehicle_state'),
      eq(schema.vehicleStateReading.metric, 'gear'), isNotNull(schema.vehicleStateReading.valueText),
      vehicleRef ? eq(schema.evidence.vehicleRef, vehicleRef) : undefined, lte(at, now)))
    .orderBy(desc(at)).limit(1);
  if (!latest) return 'unknown';
  const motion = motionOf(latest.value);
  const confirmed = new Date(latest.confirmedAt ?? latest.at).getTime();
  const stale = now.getTime() - confirmed > momentRule.gearFreshMin * 60_000;
  return stale && motion === 'parked' ? 'unknown' : motion;
}

async function readJustVisited(db: Db, subjectRef: string, now: Date): Promise<Set<string>> {
  const since = new Date(now.getTime() - momentRule.justVisitedHours * 3_600_000);
  const rows = await db.select({ placeId: schema.placeVisit.placeId }).from(schema.placeVisit)
    .where(and(eq(schema.placeVisit.subjectRef, subjectRef), lte(schema.placeVisit.arrivedAt, now),
      or(gte(schema.placeVisit.arrivedAt, since), gte(schema.placeVisit.departedAt, since))));
  return new Set(rows.map((r) => r.placeId));
}

/** The phone needs neither reading: only the car's moment depends on the vehicle. */
export async function readMoment(db: Db, subjectRef: string, surface: Surface, now: Date, vehicleRef?: string): Promise<MomentContext> {
  if (surface === 'phone') return { surface, motion: 'unknown', now, justVisited: new Set() };
  return { surface, motion: await readMotion(db, subjectRef, vehicleRef, now), now, justVisited: await readJustVisited(db, subjectRef, now) };
}
