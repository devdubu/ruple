// Visit judgment: turns zone and navigation observations into "one visit" rows (track A core DB design v0.1,
// place_visit, decisions V1–V4 on 2026-11-05). Pure function; reading and saving live in visit-store.ts.
//
// Rules
// - A visit needs a zone entry (V2). A zone exit only sets the departure time; an exit with no entry is ignored.
// - Observations of the same place within 30 minutes of the visit's last observation join that visit.
// - certain: the zone entry came after a route to that place started, within max(2 × planned duration, 2 hours),
//   and the route was not cancelled before the entry (V1). Otherwise observed.
// - A navigation intent without an entry makes no visit.
// - A stay under 5 minutes with no route to the place is a drive-by, not a visit. A navigated stop counts even if short.
// - nav_arrival is not used: it never arrived in the 2026-11-02 measurement.

export const VISIT_METHOD_VERSION = 'visit-v1';

export const visitRule = {
  mergeWindowMin: 30,
  /** V1: the route counts when the entry comes within max(planned × factor, minimum). */
  routeFactor: 2,
  routeMinimumMin: 120,
  minStayMin: 5,
  /** A destination read this soon after a route start belongs to that start. */
  destinationReadMaxS: 60,
} as const;

export interface ZoneEvent {
  evidenceId: string;
  placeId: string;
  kind: 'geofence_enter' | 'geofence_exit';
  at: Date;
  /** false when the time is only the receive time (no location fix time). */
  exact: boolean;
  synthetic: boolean;
  vehicleRef: string | null;
}

export interface IntentEvent {
  evidenceId: string;
  event: 'route_started' | 'route_cancelled' | 'destination_read';
  /** Only a destination read with a destination carries the place. */
  placeId: string | null;
  hasDestination: boolean;
  plannedDurationS: number | null;
  at: Date;
  synthetic: boolean;
}

export interface JudgedVisit {
  placeId: string;
  vehicleRef: string | null;
  arrivedAt: Date;
  departedAt: Date | null;
  timePrecision: 'exact' | 'approximate';
  strength: 'certain' | 'observed';
  includesSynthetic: boolean;
  evidence: { evidenceId: string; role: 'arrival' | 'departure' | 'intent' | 'merged' }[];
}

interface Route { placeId: string; startedAt: Date; until: Date; evidenceIds: string[]; synthetic: boolean }

const MIN = 60_000;
const byTime = <T extends { at: Date }>(a: T, b: T) => a.at.getTime() - b.at.getTime();

/**
 * Pairs each route start with the destination read right after it (RouteStartInfo has no place identifier),
 * and ends the route at a cancellation or at the next route start.
 */
export function routesFrom(intents: IntentEvent[]): Route[] {
  const sorted = [...intents].sort(byTime);
  const routes: Route[] = [];
  sorted.forEach((start, i) => {
    if (start.event !== 'route_started') return;
    const read = sorted.slice(i + 1).find((e) => e.event === 'destination_read'
      && e.at.getTime() - start.at.getTime() <= visitRule.destinationReadMaxS * 1000);
    if (!read?.placeId || !read.hasDestination) return;
    const planned = (start.plannedDurationS ?? 0) * 1000 * visitRule.routeFactor;
    let until = new Date(start.at.getTime() + Math.max(planned, visitRule.routeMinimumMin * MIN));
    const end = sorted.slice(i + 1).find((e) => e.event === 'route_cancelled' || e.event === 'route_started');
    if (end && end.at < until) until = end.at;
    routes.push({ placeId: read.placeId, startedAt: start.at, until, evidenceIds: [start.evidenceId, read.evidenceId],
      synthetic: start.synthetic || read.synthetic });
  });
  return routes;
}

export function judgeVisits(zoneEvents: ZoneEvent[], intents: IntentEvent[]): JudgedVisit[] {
  const routes = routesFrom(intents);
  const visits: JudgedVisit[] = [];
  const byPlace = new Map<string, ZoneEvent[]>();
  for (const e of zoneEvents) byPlace.set(e.placeId, [...(byPlace.get(e.placeId) ?? []), e]);

  for (const [placeId, events] of byPlace) {
    let current: JudgedVisit | undefined;
    let lastAt = new Date(0);
    for (const e of [...events].sort(byTime)) {
      const near = current && e.at.getTime() - lastAt.getTime() <= visitRule.mergeWindowMin * MIN;
      if (e.kind === 'geofence_enter') {
        if (current && near) {
          // Back inside within 30 minutes: same visit, and the earlier exit was not the departure.
          for (const link of current.evidence) if (link.role === 'departure') link.role = 'merged';
          current.departedAt = null;
          current.evidence.push({ evidenceId: e.evidenceId, role: 'merged' });
        } else {
          current = {
            placeId, vehicleRef: e.vehicleRef, arrivedAt: e.at, departedAt: null, timePrecision: e.exact ? 'exact' : 'approximate',
            strength: 'observed', includesSynthetic: e.synthetic,
            evidence: [{ evidenceId: e.evidenceId, role: 'arrival' }],
          };
          visits.push(current);
        }
      } else {
        // An exit belongs to the open visit unless it comes long after it (then the entry was missed).
        if (!current || (!near && current.departedAt)) continue;
        for (const link of current.evidence) if (link.role === 'departure') link.role = 'merged';
        current.departedAt = e.at;
        current.evidence.push({ evidenceId: e.evidenceId, role: 'departure' });
      }
      lastAt = e.at;
      current.includesSynthetic ||= e.synthetic;
    }
  }

  for (const visit of visits) {
    const route = routes.find((r) => r.placeId === visit.placeId
      && r.startedAt <= visit.arrivedAt && visit.arrivedAt <= r.until);
    if (!route) continue;
    visit.strength = 'certain';
    visit.includesSynthetic ||= route.synthetic;
    visit.evidence.unshift(...route.evidenceIds.map((evidenceId) => ({ evidenceId, role: 'intent' as const })));
  }
  const isDriveBy = (v: JudgedVisit) => v.strength === 'observed' && v.departedAt !== null
    && v.departedAt.getTime() - v.arrivedAt.getTime() < visitRule.minStayMin * MIN;
  return visits.filter((v) => !isDriveBy(v)).sort((a, b) => a.arrivedAt.getTime() - b.arrivedAt.getTime());
}
