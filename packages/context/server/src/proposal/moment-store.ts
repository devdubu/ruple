// Reads what the moment rules need (moment.ts): the car's latest gear and the places visited just now.
import { and, desc, eq, gte, lte, or, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from '../runtime-types';
import { momentRule, motionOf, type MomentContext, type Motion, type Surface } from './moment';

/** The latest gear the vehicle reported. Gear is sent on every change, so the latest one still holds. */
async function readMotion(db: Db, subjectRef: string, vehicleRef: string | undefined, now: Date): Promise<Motion> {
  const at = sql`coalesce(${schema.evidence.observedAt}, ${schema.evidence.receivedAt})`;
  const [latest] = await db.select({ value: schema.vehicleStateReading.valueText }).from(schema.evidence)
    .innerJoin(schema.vehicleStateReading, eq(schema.vehicleStateReading.evidenceId, schema.evidence.id))
    .where(and(eq(schema.evidence.subjectRef, subjectRef), eq(schema.evidence.kind, 'vehicle_state'),
      eq(schema.vehicleStateReading.metric, 'gear'), vehicleRef ? eq(schema.evidence.vehicleRef, vehicleRef) : undefined,
      lte(at, now)))
    .orderBy(desc(at)).limit(1);
  return motionOf(latest?.value);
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
