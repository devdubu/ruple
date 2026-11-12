// Asks the user about a recent visit: is this a repair shop, and what was done there.
// TMAP's business category only raises the question; only the user's answer is kept (TMAP answers expire, see stored-routes).
// Follows the unreviewed draft contracts/drafts/context-place-check.
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { maintenanceItemAnswers } from '../db/values';
import type { StoredRoutes } from '../external/stored-routes';
import type { PlaceMatch } from '../external/tmap-client';
import { stableId } from '../ids';
import { judgeSubject } from '../jobs/judgment-job';
import { asksPlacesNow, type Surface } from '../proposal/moment';
import { readMoment } from '../proposal/moment-store';
import { ContextError, type DataMode, type Db, type Principal } from '../runtime-types';

export type MaintenanceItem = (typeof maintenanceItemAnswers)[number];
export type PlaceCheckQuestion = 'is_maintenance' | 'item_done';

export interface PlaceCheck {
  placeId: string;
  placeName: string;
  visitId: string;
  arrivedAt: string;
  question: PlaceCheckQuestion;
  match: { provider: 'tmap'; name: string; businessCategory: string; distanceM: number; fetchedAt: string } | null;
}

export interface PlaceChecks { asOf: string; dataMode: DataMode; checks: PlaceCheck[] }
export interface PlaceCheckAnswer { visitId: string; isMaintenance: boolean; itemDone?: MaintenanceItem }
export interface PlaceCheckResult { placeId: string; visitId: string; recorded: boolean; isMaintenance: boolean }

const DAY = 86_400_000;
/** An older visit is too far back to remember what was done. */
const RECENT_VISIT_MS = 14 * DAY;
/** A search hit further away than this is a different branch. */
const MATCH_WITHIN_M = 300;
/** Asking is kept to a minimum, and each new name is one TMAP call. */
const MAX_CHECKS = 3;
const MAX_LOOKUPS = 5;
const MAINTENANCE_WORD = '정비';

function distanceM(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(h)));
}

const categoryText = (match: PlaceMatch) => [match.categories.upper, match.categories.middle, match.categories.lower].filter(Boolean).join(' > ');

async function repairShopMatch(routes: StoredRoutes, name: string, point: { latitude: number; longitude: number }) {
  const answer = await routes.searchPlaces(name);
  if (answer.status !== 'ok') return null;
  const nearby = answer.places.map((place) => ({ place, distance: distanceM(point, place) }))
    .filter(({ place, distance }) => distance <= MATCH_WITHIN_M && categoryText(place).includes(MAINTENANCE_WORD))
    .sort((a, b) => a.distance - b.distance)[0];
  return nearby ? {
    provider: 'tmap' as const, name: nearby.place.name, businessCategory: categoryText(nearby.place),
    distanceM: nearby.distance, fetchedAt: answer.fetchedAt,
  } : null;
}

async function dataModeOf(db: Db, principal: Principal): Promise<DataMode> {
  const [latest] = await db.select({ dataMode: schema.placeVisit.dataMode }).from(schema.placeVisit)
    .where(eq(schema.placeVisit.subjectRef, principal.userId)).orderBy(desc(schema.placeVisit.arrivedAt)).limit(1);
  return (latest?.dataMode ?? (principal.source === 'development' ? 'test' : 'real')) as DataMode;
}

/** Which questions were already answered, whatever the answer was. */
async function answered(db: Db, subjectRef: string, placeIds: string[], visitIds: string[]) {
  if (!placeIds.length) return { places: new Set<string>(), visits: new Set<string>() };
  const rows = await db.select({ key: schema.userDeclaration.declarationKey, placeId: schema.evidence.placeId, visitId: schema.userDeclaration.placeVisitId })
    .from(schema.userDeclaration).innerJoin(schema.evidence, eq(schema.evidence.id, schema.userDeclaration.evidenceId))
    .where(and(eq(schema.evidence.subjectRef, subjectRef), inArray(schema.evidence.placeId, placeIds),
      inArray(schema.userDeclaration.declarationKey, ['place_category_confirmed', 'maintenance_item_done'])));
  return {
    places: new Set(rows.filter((r) => r.key === 'place_category_confirmed').map((r) => r.placeId as string)),
    visits: new Set(rows.filter((r) => r.key === 'maintenance_item_done' && visitIds.includes(r.visitId as string)).map((r) => r.visitId as string)),
  };
}

/** On the car, only while it is known to be parked (proposal/moment.ts); the phone always asks. */
export async function readPlaceChecks(db: Db, routes: StoredRoutes, principal: Principal, now: Date, surface: Surface = 'phone'): Promise<PlaceChecks> {
  const subjectRef = principal.userId;
  const dataMode = await dataModeOf(db, principal);
  const moment = await readMoment(db, subjectRef, surface, now, principal.vehicleId);
  if (!asksPlacesNow(surface, moment.motion)) return { asOf: now.toISOString(), dataMode, checks: [] };
  const rows = await db.select({ visit: schema.placeVisit, place: schema.place }).from(schema.placeVisit)
    .innerJoin(schema.place, eq(schema.place.id, schema.placeVisit.placeId))
    .where(and(eq(schema.placeVisit.subjectRef, subjectRef), eq(schema.placeVisit.dataMode, dataMode),
      gte(schema.placeVisit.arrivedAt, new Date(now.getTime() - RECENT_VISIT_MS)),
      isNull(schema.place.usageStoppedAt), isNull(schema.place.learningExcludedAt), eq(schema.place.sensitive, false)))
    .orderBy(desc(schema.placeVisit.arrivedAt));
  const seen = new Set<string>();
  const latestVisits = rows.filter(({ visit }) => !seen.has(visit.placeId) && seen.add(visit.placeId));
  const done = await answered(db, subjectRef, latestVisits.map((r) => r.place.id), latestVisits.map((r) => r.visit.id));

  const checks: PlaceCheck[] = [];
  let lookups = 0;
  for (const { visit, place } of latestVisits) {
    if (checks.length >= MAX_CHECKS || !place.name) continue;
    const base = { placeId: place.id, placeName: place.name, visitId: visit.id, arrivedAt: visit.arrivedAt.toISOString() };
    if (place.category === 'maintenance') {
      if (!done.visits.has(visit.id)) checks.push({ ...base, question: 'item_done', match: null });
      continue;
    }
    if (place.category !== null || done.places.has(place.id) || place.latitude === null || place.longitude === null || lookups >= MAX_LOOKUPS) continue;
    lookups += 1;
    const match = await repairShopMatch(routes, place.name, { latitude: place.latitude, longitude: place.longitude });
    if (match) checks.push({ ...base, question: 'is_maintenance', match });
  }
  return { asOf: now.toISOString(), dataMode, checks };
}

export async function answerPlaceCheck(db: Db, principal: Principal, placeId: string, answer: PlaceCheckAnswer, now: Date): Promise<PlaceCheckResult> {
  const subjectRef = principal.userId;
  if (answer.isMaintenance && !answer.itemDone) throw new ContextError('INVALID_REQUEST', 'a repair shop answer needs the item done');
  if (!answer.isMaintenance && answer.itemDone) throw new ContextError('INVALID_REQUEST', 'an item needs a repair shop');
  const [row] = await db.select({ visit: schema.placeVisit, place: schema.place }).from(schema.placeVisit)
    .innerJoin(schema.place, eq(schema.place.id, schema.placeVisit.placeId))
    .where(and(eq(schema.placeVisit.id, answer.visitId), eq(schema.placeVisit.placeId, placeId), eq(schema.placeVisit.subjectRef, subjectRef),
      isNull(schema.place.usageStoppedAt)));
  if (!row) throw new ContextError('NOT_FOUND', 'visit not found');
  const alreadyShop = row.place.category === 'maintenance';
  if (alreadyShop && !answer.isMaintenance) throw new ContextError('INVALID_REQUEST', 'this place is already a repair shop');

  const dataMode = row.visit.dataMode as DataMode;
  const declare = async (tx: Db, id: string, values: Omit<typeof schema.userDeclaration.$inferInsert, 'evidenceId'>) => {
    const inserted = await tx.insert(schema.evidence).values({
      id, subjectRef, vehicleRef: principal.vehicleId ?? null, deviceRef: principal.deviceId ?? null, dataMode, dataOrigin: 'user_input', usageScope: 'allowed',
      kind: 'user_declaration', source: 'user', basis: 'user_confirmed', status: 'present', placeId, receivedAt: now, observedAt: now,
    }).onConflictDoNothing().returning({ id: schema.evidence.id });
    if (inserted.length) await tx.insert(schema.userDeclaration).values({ evidenceId: id, ...values });
    return inserted.length > 0;
  };

  const recorded = await db.transaction(async (tx) => {
    let wrote = false;
    if (!alreadyShop) {
      // The first answer about a place stands, so a repeated request changes nothing.
      wrote = await declare(tx, stableId(`place-check:category:${placeId}`), {
        declarationKey: 'place_category_confirmed', valueText: answer.isMaintenance ? 'maintenance' : 'not_maintenance',
      });
      if (!wrote) return false;
    }
    if (answer.isMaintenance) {
      await tx.update(schema.place).set({ category: 'maintenance', categorySource: 'user' }).where(eq(schema.place.id, placeId));
      const item = await declare(tx, stableId(`place-check:item:${answer.visitId}`), {
        declarationKey: 'maintenance_item_done', valueText: answer.itemDone, placeVisitId: answer.visitId,
      });
      wrote = wrote || item;
    }
    return wrote;
  });

  // The answer is saved either way. A proposal that cannot be made now follows at the next judgment pass.
  if (recorded && answer.isMaintenance) await judgeSubject(db, subjectRef, dataMode, now).catch(() => false);
  return { placeId, visitId: answer.visitId, recorded, isMaintenance: answer.isMaintenance };
}
