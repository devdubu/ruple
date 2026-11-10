// The morning commute at a glance: drive and transit times side by side and the car's last known state.
// Follows the unreviewed draft contracts/drafts/context-commute-briefing.
// Every value says where it came from: TMAP answers are not kept as history, Pleos values may be old.
import { and, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { StoredAnswer, StoredRoutes } from '../external/stored-routes';
import type { CarRoute, Point, TransitRoute } from '../external/tmap-client';
import { currentStatus, type FactStatus } from '../places/place-facts';
import { approvedCondition, type Modification, type ProposalCondition } from '../proposal/conditions';
import type { DataMode, Db, Principal } from '../runtime-types';
import { readCommuteInput } from './commute-store';
import type { VisitInput } from './judge-commute';

export type BriefingSurface = 'phone' | 'car';

const MINUTE = 60_000;
const DAY = 86_400_000;
const SEOUL_OFFSET = 9 * 3_600_000;
/** Departing this soon, today's traffic is the better guide. */
const LIVE_WITHIN_MS = 15 * MINUTE;
/** Opened this long after the usual time, the user is likely on the way, so today still counts. */
const JUST_LEFT_MS = 60 * MINUTE;
/** A navigation reading older than this no longer describes the drive. */
const NAVIGATION_FRESH_MS = 15 * MINUTE;
/** Differences below this are not worth a recommendation. */
const SIMILAR_S = 300;
/** My own drives over this window make "usual"; fewer days than this say nothing yet. */
const HABIT_WINDOW_DAYS = 28;
const HABIT_MIN_DAYS = 3;
/** A home exit to office arrival outside this range is not one drive (a stop on the way, a missed event). */
const DRIVE_RANGE_S = { min: 3 * 60, max: 3 * 3600 };
const VEHICLE_METRICS = ['ev_soc_percent', 'fuel_percent', 'range_remaining_m', 'cabin_temperature_c', 'door_lock'];

type CarSource = 'tmap' | 'pleos_navigation';
export type CarTravel = StoredAnswer<CarRoute & { source: CarSource; basis: 'now' | 'predicted' }>;
export type TransitTravel = StoredAnswer<TransitRoute & { source: 'tmap'; basis: 'now' }>;

export interface VehicleFact {
  metric: string;
  area: string | null;
  source: 'pleos_vehicle';
  status: FactStatus;
  value: number | string | null;
  unit: string | null;
  receivedAt: string;
  lastConfirmedAt: string | null;
}

export interface CommuteBriefing {
  asOf: string;
  dataMode: DataMode;
  surface: BriefingSurface;
  missingPlaces: ('home' | 'office')[];
  trip: {
    from: { placeId: string; name: string | null };
    to: { placeId: string; name: string | null };
    departure: { localTime: string; at: string; basis: 'approved' | 'pattern' } | null;
    car: CarTravel;
    transit: TransitTravel;
    comparison: { faster: 'car' | 'transit' | 'similar'; differenceS: number; sameTime: boolean } | null;
    /** From the car's own records, not from TMAP: how long the drive usually takes and how often the user drove. */
    habit: { usualDriveS: number | null; driveDays: number; weekdays: number; windowDays: number };
  } | null;
  vehicle: VehicleFact[];
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

/** Weekday drives from home to the office over the last four weeks, as the car's zone events recorded them. */
export function commuteHabit(visits: VisitInput[], homeId: string, officeId: string, now: Date) {
  const since = now.getTime() - HABIT_WINDOW_DAYS * DAY;
  const byDate = new Map<string, VisitInput[]>();
  for (const visit of visits) {
    if (visit.at.getTime() < since || visit.at > now) continue;
    const date = new Date(visit.at.getTime() + SEOUL_OFFSET).toISOString().slice(0, 10);
    if ([0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())) continue;
    byDate.set(date, [...(byDate.get(date) ?? []), visit]);
  }
  const drives: number[] = [];
  for (const day of byDate.values()) {
    const sorted = [...day].sort((a, b) => a.at.getTime() - b.at.getTime());
    const arrival = sorted.find((v) => v.placeId === officeId && v.kind !== 'geofence_exit');
    if (!arrival) continue;
    const exit = sorted.filter((v) => v.placeId === homeId && v.kind === 'geofence_exit' && v.at < arrival.at).pop();
    const seconds = exit ? (arrival.at.getTime() - exit.at.getTime()) / 1000 : arrival.tripDurationS ?? null;
    if (seconds !== null && seconds >= DRIVE_RANGE_S.min && seconds <= DRIVE_RANGE_S.max) drives.push(Math.round(seconds));
  }
  return { usualDriveS: drives.length >= HABIT_MIN_DAYS ? median(drives) : null, driveDays: drives.length,
    weekdays: Math.round(HABIT_WINDOW_DAYS * 5 / 7), windowDays: HABIT_WINDOW_DAYS };
}

/** The usual departure the next time it applies, or today's if it has only just passed. */
export function nextDeparture(localTime: string, weekdays: number[], now: Date): Date | null {
  const days = new Set(weekdays.map((day) => day % 7));
  const seoulDate = new Date(now.getTime() + SEOUL_OFFSET).toISOString().slice(0, 10);
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = new Date(Date.parse(`${seoulDate}T00:00:00Z`) + offset * DAY);
    if (!days.has(day.getUTCDay())) continue;
    const at = new Date(`${day.toISOString().slice(0, 10)}T${localTime}:00+09:00`);
    if (at.getTime() > now.getTime() - JUST_LEFT_MS) return at;
  }
  return null;
}

/** What the user approved comes first; until then, the time their trips show. */
async function usualDeparture(db: Db, subjectRef: string, dataMode: DataMode) {
  const [approved] = await db.select({
    condition: schema.routineProposal.estimatedCondition, modification: schema.proposalResponse.modification,
  }).from(schema.proposalResponse)
    .innerJoin(schema.routineProposal, and(eq(schema.routineProposal.proposalId, schema.proposalResponse.proposalId),
      eq(schema.routineProposal.version, schema.proposalResponse.version)))
    .where(and(eq(schema.proposalResponse.subjectRef, subjectRef), eq(schema.routineProposal.dataMode, dataMode),
      eq(schema.routineProposal.routineKind, 'commute'), inArray(schema.proposalResponse.response, ['approved', 'approved_modified'])))
    .orderBy(desc(schema.proposalResponse.respondedAt)).limit(1);
  if (approved) {
    const condition = approvedCondition(approved.condition as ProposalCondition, approved.modification as Modification | null);
    if (condition.kind === 'commute' && condition.departure) {
      return { localTime: condition.departure, weekdays: condition.weekdays, basis: 'approved' as const };
    }
  }
  const [pattern] = await db.select({ estimate: schema.personalPattern.estimate }).from(schema.personalPattern)
    .where(and(eq(schema.personalPattern.subjectRef, subjectRef), eq(schema.personalPattern.dataMode, dataMode),
      eq(schema.personalPattern.patternKind, 'commute_departure')))
    .orderBy(desc(schema.personalPattern.computedAt)).limit(1);
  const estimate = pattern?.estimate as { departure?: string | null; weekdays?: number[] } | undefined;
  return estimate?.departure && estimate.weekdays
    ? { localTime: estimate.departure, weekdays: estimate.weekdays, basis: 'pattern' as const } : null;
}

const usable = (subjectRef: string, dataMode: DataMode, kind: string, vehicleId?: string): SQL | undefined => and(
  eq(schema.evidence.subjectRef, subjectRef), eq(schema.evidence.dataMode, dataMode), eq(schema.evidence.kind, kind),
  eq(schema.evidence.usageScope, 'allowed'), isNull(schema.evidence.usageStoppedAt),
  ...(vehicleId ? [eq(schema.evidence.vehicleRef, vehicleId)] : []),
);

/** The navigation's own estimate, when it is guiding to the office right now. */
async function drivingToOffice(db: Db, principal: Principal, dataMode: DataMode, officeId: string, now: Date): Promise<CarTravel | null> {
  const [latest] = await db.select({ evidence: schema.evidence, destination: schema.destinationObservation }).from(schema.evidence)
    .innerJoin(schema.destinationObservation, eq(schema.destinationObservation.evidenceId, schema.evidence.id))
    .where(usable(principal.userId, dataMode, 'current_destination', principal.vehicleId))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  const { plannedDurationS: durationS, plannedDistanceM: distanceM } = latest?.destination ?? {};
  if (!latest || latest.evidence.placeId !== officeId || !latest.destination.hasDestination) return null;
  if (now.getTime() - latest.evidence.receivedAt.getTime() > NAVIGATION_FRESH_MS) return null;
  if (durationS === null || durationS === undefined || distanceM === null || distanceM === undefined) return null;
  return {
    status: 'ok', durationS, distanceM, tollWon: null, source: 'pleos_navigation', basis: 'now',
    fetchedAt: (latest.evidence.observedAt ?? latest.evidence.receivedAt).toISOString(),
  };
}

async function carTravel(routes: StoredRoutes, from: Point, to: Point, departAt: Date | null, now: Date): Promise<CarTravel> {
  const future = departAt && departAt.getTime() - now.getTime() > LIVE_WITHIN_MS ? departAt : undefined;
  const answer = await routes.carRoute(from, to, future);
  return answer.status === 'ok' ? { ...answer, source: 'tmap', basis: future ? 'predicted' : 'now' } : answer;
}

function compare(car: CarTravel, transit: TransitTravel) {
  if (car.status !== 'ok' || transit.status !== 'ok') return null;
  const differenceS = Math.abs(car.durationS - transit.durationS);
  const faster = differenceS <= SIMILAR_S ? 'similar' as const : car.durationS < transit.durationS ? 'car' as const : 'transit' as const;
  // TMAP transit has no future departure, so a predicted drive is compared with today's timetable.
  return { faster, differenceS, sameTime: car.basis === 'now' };
}

async function vehicleFacts(db: Db, principal: Principal, dataMode: DataMode, now: Date): Promise<VehicleFact[]> {
  const reading = schema.vehicleStateReading;
  const rows = await db.selectDistinctOn([reading.metric, reading.area], { evidence: schema.evidence, reading }).from(schema.evidence)
    .innerJoin(reading, eq(reading.evidenceId, schema.evidence.id))
    .where(and(usable(principal.userId, dataMode, 'vehicle_state', principal.vehicleId), inArray(reading.metric, VEHICLE_METRICS)))
    .orderBy(reading.metric, reading.area, desc(schema.evidence.receivedAt));
  return rows.map(({ evidence, reading: value }) => ({
    metric: value.metric, area: value.area, source: 'pleos_vehicle', status: currentStatus(evidence, now),
    value: value.valueNumber ?? value.valueText, unit: value.unit, receivedAt: evidence.receivedAt.toISOString(),
    lastConfirmedAt: evidence.lastConfirmedAt?.toISOString() ?? null,
  }));
}

async function latestDataMode(db: Db, principal: Principal): Promise<DataMode> {
  const [latest] = await db.select({ dataMode: schema.evidence.dataMode }).from(schema.evidence)
    .where(and(eq(schema.evidence.subjectRef, principal.userId), eq(schema.evidence.kind, 'bookmark_list'),
      eq(schema.evidence.usageScope, 'allowed'), isNull(schema.evidence.usageStoppedAt)))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  return (latest?.dataMode ?? (principal.source === 'development' ? 'test' : 'real')) as DataMode;
}

async function registeredPlace(db: Db, subjectRef: string, placeId: string | undefined) {
  if (!placeId) return undefined;
  const [place] = await db.select().from(schema.place)
    .where(and(eq(schema.place.id, placeId), eq(schema.place.subjectRef, subjectRef), isNull(schema.place.usageStoppedAt)));
  return place?.latitude != null && place.longitude != null ? { ...place, point: { latitude: place.latitude, longitude: place.longitude } } : undefined;
}

export async function readCommuteBriefing(db: Db, routes: StoredRoutes, principal: Principal, surface: BriefingSurface, now: Date): Promise<CommuteBriefing> {
  const subjectRef = principal.userId;
  const dataMode = await latestDataMode(db, principal);
  const { registered, visits } = await readCommuteInput(db, subjectRef, dataMode, now);
  const home = await registeredPlace(db, subjectRef, registered.homePlaceId);
  const office = await registeredPlace(db, subjectRef, registered.officePlaceId);
  const vehicle = await vehicleFacts(db, principal, dataMode, now);
  const base = { asOf: now.toISOString(), dataMode, surface, vehicle };
  if (!home || !office) {
    return { ...base, trip: null, missingPlaces: [...(home ? [] : ['home' as const]), ...(office ? [] : ['office' as const])] };
  }

  const usual = await usualDeparture(db, subjectRef, dataMode);
  const departAt = usual ? nextDeparture(usual.localTime, usual.weekdays, now) : null;
  const navigation = surface === 'car' ? await drivingToOffice(db, principal, dataMode, office.id, now) : null;
  const [car, transitAnswer] = await Promise.all([
    navigation ?? carTravel(routes, home.point, office.point, departAt, now),
    routes.transitRoute(home.point, office.point),
  ]);
  const transit: TransitTravel = transitAnswer.status === 'ok' ? { ...transitAnswer, source: 'tmap', basis: 'now' } : transitAnswer;
  return {
    ...base, missingPlaces: [],
    trip: {
      from: { placeId: home.id, name: home.name }, to: { placeId: office.id, name: office.name },
      departure: usual && departAt ? { localTime: usual.localTime, at: departAt.toISOString(), basis: usual.basis } : null,
      car, transit, comparison: compare(car, transit), habit: commuteHabit(visits, home.id, office.id, now),
    },
  };
}
