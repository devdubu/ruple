import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { stableId } from '../ids';
import type { DataMode, Db } from '../runtime-types';
import { judgeVisits, VISIT_METHOD_VERSION, type IntentEvent, type JudgedVisit, type ZoneEvent } from './judge-visits';

const usable = (subjectRef: string, dataMode: DataMode) => and(
  eq(schema.evidence.subjectRef, subjectRef), eq(schema.evidence.dataMode, dataMode),
  eq(schema.evidence.usageScope, 'allowed'), isNull(schema.evidence.usageStoppedAt),
);

// Time order rule (Share/db/rules.md): observed time, then device receive time, then server receive time.
const timeOf = (e: typeof schema.evidence.$inferSelect) => e.observedAt ?? e.deviceReceivedAt ?? e.receivedAt;

/** Reads every usable zone event and navigation intent of the subject (V3: the whole history each time). */
export async function readVisitInput(db: Db, subjectRef: string, dataMode: DataMode) {
  const zoneRows = await db.select({ evidence: schema.evidence, visit: schema.visitObservation })
    .from(schema.evidence)
    .innerJoin(schema.visitObservation, eq(schema.visitObservation.evidenceId, schema.evidence.id))
    .where(and(usable(subjectRef, dataMode), eq(schema.evidence.kind, 'visit'), eq(schema.evidence.status, 'present'),
      inArray(schema.visitObservation.visitKind, ['geofence_enter', 'geofence_exit'])));
  const zoneEvents: ZoneEvent[] = zoneRows.filter((r) => r.evidence.placeId).map((r) => ({
    evidenceId: r.evidence.id,
    placeId: r.evidence.placeId as string,
    kind: r.visit.visitKind as ZoneEvent['kind'],
    at: timeOf(r.evidence),
    exact: r.evidence.observedAt !== null,
    synthetic: r.evidence.dataOrigin === 'synthetic_seed',
    vehicleRef: r.evidence.vehicleRef,
  }));

  // Confirmed-absent reads (empty destination) are kept: they still tell which read follows which start.
  const intentRows = await db.select({ evidence: schema.evidence, detail: schema.destinationObservation })
    .from(schema.evidence)
    .innerJoin(schema.destinationObservation, eq(schema.destinationObservation.evidenceId, schema.evidence.id))
    .where(and(usable(subjectRef, dataMode), eq(schema.evidence.kind, 'current_destination'),
      inArray(schema.evidence.status, ['present', 'confirmed_absent'])));
  const intents: IntentEvent[] = intentRows.map((r) => ({
    evidenceId: r.evidence.id,
    event: r.detail.intentEvent as IntentEvent['event'],
    placeId: r.evidence.placeId,
    hasDestination: r.detail.hasDestination,
    plannedDurationS: r.detail.plannedDurationS,
    at: timeOf(r.evidence),
    synthetic: r.evidence.dataOrigin === 'synthetic_seed',
  }));
  return { zoneEvents, intents };
}

/** Same subject, mode, place and arrival time give the same visit ID, so re-running updates instead of duplicating. */
export function visitIdFor(subjectRef: string, dataMode: DataMode, visit: Pick<JudgedVisit, 'placeId' | 'arrivedAt'>) {
  return stableId(`visit:${subjectRef}:${dataMode}:${visit.placeId}:${visit.arrivedAt.toISOString()}`);
}

/**
 * Saves judged visits. An existing visit keeps its ID and creation time and takes the new departure, strength and
 * links, so answers pointing at it (user_declaration.place_visit_id) stay valid.
 * 🚧 A visit whose evidence later stops being usable is not removed yet.
 */
export async function saveVisits(db: Db, subjectRef: string, dataMode: DataMode, visits: JudgedVisit[], now: Date) {
  if (!visits.length) return [];
  return db.transaction(async (tx) => {
    const ids: string[] = [];
    for (const visit of visits) {
      const id = visitIdFor(subjectRef, dataMode, visit);
      ids.push(id);
      await tx.insert(schema.placeVisit).values({
        id, subjectRef, vehicleRef: visit.vehicleRef, dataMode, placeId: visit.placeId, arrivedAt: visit.arrivedAt,
        departedAt: visit.departedAt, timePrecision: visit.timePrecision, strength: visit.strength,
        methodVersion: VISIT_METHOD_VERSION, includesSynthetic: visit.includesSynthetic, createdAt: now,
      }).onConflictDoUpdate({
        target: schema.placeVisit.id,
        set: {
          departedAt: visit.departedAt, timePrecision: visit.timePrecision, strength: visit.strength,
          methodVersion: VISIT_METHOD_VERSION, includesSynthetic: visit.includesSynthetic,
        },
      });
      await tx.insert(schema.placeVisitEvidence)
        .values(visit.evidence.map((link) => ({ visitId: id, evidenceId: link.evidenceId, role: link.role })))
        .onConflictDoUpdate({
          target: [schema.placeVisitEvidence.visitId, schema.placeVisitEvidence.evidenceId],
          set: { role: sql.raw('excluded.role') },
        });
    }
    return ids;
  });
}

/** Reads, judges and saves the subject's visits. */
export async function runVisitJudgment(db: Db, subjectRef: string, dataMode: DataMode, now: Date) {
  const input = await readVisitInput(db, subjectRef, dataMode);
  const visits = judgeVisits(input.zoneEvents, input.intents);
  const ids = await saveVisits(db, subjectRef, dataMode, visits, now);
  return visits.map((visit, i) => ({ id: ids[i], ...visit }));
}
