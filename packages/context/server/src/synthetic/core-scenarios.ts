import { stableId } from '../ids';
import { SYNTHETIC, seoulTime } from './commute-scenario';
import { emptyRows, type ScenarioRows } from './load';

// Synthetic scenarios S2, S3, S4, S6 of the track A core DB design v0.1 (Vault, 2026-11-05).
// Each scenario has its own synthetic user so the expected results do not depend on each other.
// The input shapes follow the 2026-11-02 emulator measurement (Share/raw/emulator-2026-11-02):
// - RouteStartInfo has no place identifier, so the car app reads getDestinationInfo() right after a route starts.
// - Navigation callbacks carry no time: only device_received_at is set.
// - Proximity alerts carry no time either: observed_at is the last location fix (1–2 ms before receipt).
// S4's maintenance answer ("engine oil") points at a place_visit, so it is loaded after visit judgment (step 3).

const NAVI = 'NaviHelper 3.0.5';
const LOCATION = 'FusedLocation 1.1.3';
const RADIUS_M = 150;

export interface PlaceSpec {
  key: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  poiId: string;
  placeSource: 'registered' | 'intended';
  category?: 'home' | 'office' | 'maintenance';
}

interface Visit { date: string; enter: string; exit: string }

function commonColumns(ref: string, subjectRef: string) {
  const common = { subjectRef, ...SYNTHETIC };
  const evidenceBase = {
    ...common, vehicleRef: `${subjectRef}-vehicle`, usageScope: 'allowed', scenarioRef: ref,
    deviceRef: `${subjectRef}-car-app`,
  } as const;
  return { common, evidenceBase };
}

/** Row builder for one scenario: one subject, one vehicle, one car app. */
export class Scenario {
  readonly rows = emptyRows();
  private readonly common: ReturnType<typeof commonColumns>['common'];
  private readonly evidenceBase: ReturnType<typeof commonColumns>['evidenceBase'];

  constructor(readonly ref: string, subjectRef: string) {
    const columns = commonColumns(ref, subjectRef);
    this.common = columns.common;
    this.evidenceBase = columns.evidenceBase;
  }

  id(name: string) { return stableId(`${this.ref}:${name}`); }

  place(p: PlaceSpec, createdAt: Date) {
    const id = this.id(`place:${p.key}`);
    this.rows.places.push({
      id, ...this.common, usageScope: 'allowed', name: p.name, address: p.address, latitude: p.latitude,
      longitude: p.longitude, poiId: p.poiId, poiProvider: 'synthetic', placeSource: p.placeSource,
      category: p.category ?? null, categorySource: p.category ? 'rule' : null, sensitive: false, createdAt,
    });
    return id;
  }

  /** Zone registered by the car app a few seconds after the place became known. */
  geofence(p: PlaceSpec, placeId: string, requestedAt: Date) {
    const id = this.id(`geofence:${p.key}`);
    this.rows.geofences.push({
      id, ...this.common, placeId, latitude: p.latitude, longitude: p.longitude, radiusM: RADIUS_M,
      alertRef: `${this.ref}-alert-${p.key}`, requestedAt, registeredAt: new Date(requestedAt.getTime() + 5_000),
    });
    return id;
  }

  /** Bookmark list as received from getBookmarkInfoList(); HOME and OFFICE are empty (unset) as measured. */
  bookmarkList(at: Date, defaultPlaceId: string) {
    const id = this.id('evidence:bookmark');
    this.rows.evidence.push({
      id, ...this.evidenceBase, kind: 'bookmark_list', source: 'navihelper', basis: 'registered', status: 'present',
      sourceVersion: NAVI, deviceReceivedAt: at, receivedAt: new Date(at.getTime() + 2_000),
    });
    this.rows.placeListItems.push(
      { evidenceId: id, position: 0, category: 'HOME', hasContent: false, placeId: null },
      { evidenceId: id, position: 1, category: 'OFFICE', hasContent: false, placeId: null },
      { evidenceId: id, position: 2, category: 'DEFAULT', hasContent: true, placeId: defaultPlaceId },
    );
  }

  /** A bookmark list given item by item. Slots without a place are unset, as measured. */
  bookmarks(at: Date, items: { category: 'HOME' | 'OFFICE' | 'DEFAULT'; placeId: string | null }[]) {
    const id = this.id('evidence:bookmark');
    this.rows.evidence.push({
      id, ...this.evidenceBase, kind: 'bookmark_list', source: 'navihelper', basis: 'registered',
      status: items.some((i) => i.placeId) ? 'present' : 'confirmed_absent', sourceVersion: NAVI, deviceReceivedAt: at,
      receivedAt: new Date(at.getTime() + 2_000),
    });
    this.rows.placeListItems.push(...items.map((item, position) => ({
      evidenceId: id, position, category: item.category, hasContent: item.placeId !== null, placeId: item.placeId,
    })));
  }

  /**
   * One navigation intent event. destination_read with a destination links the place;
   * an empty read (after cancelling, or with no guidance) is a confirmed absence.
   */
  intent(name: string, at: Date, event: 'route_started' | 'route_cancelled' | 'destination_read',
    detail: { placeId?: string; destinationName?: string; plannedDurationS?: number; plannedDistanceM?: number } = {}) {
    const id = this.id(`evidence:intent:${name}`);
    const hasDestination = event !== 'route_cancelled' && detail.destinationName !== undefined;
    const empty = event === 'destination_read' && !hasDestination;
    this.rows.evidence.push({
      id, ...this.evidenceBase, kind: 'current_destination', source: 'navihelper', basis: 'intended',
      status: empty ? 'confirmed_absent' : 'present', placeId: detail.placeId ?? null, sourceVersion: NAVI,
      deviceReceivedAt: at, receivedAt: new Date(at.getTime() + 2_000),
    });
    this.rows.destinationObservations.push({
      evidenceId: id, intentEvent: event, destinationName: hasDestination ? detail.destinationName : null,
      hasDestination, plannedDurationS: detail.plannedDurationS ?? null, plannedDistanceM: detail.plannedDistanceM ?? null,
    });
    return id;
  }

  /** Route start followed by the destination read that carries the place identifier. */
  navigateTo(name: string, at: Date, placeId: string, destinationName: string, plannedDurationS: number, plannedDistanceM: number) {
    this.intent(`${name}:start`, at, 'route_started', { destinationName, plannedDurationS, plannedDistanceM });
    this.intent(`${name}:read`, new Date(at.getTime() + 1_000), 'destination_read', { placeId, destinationName });
  }

  zone(name: string, kind: 'geofence_enter' | 'geofence_exit', at: Date, placeId: string, geofenceId: string) {
    const id = this.id(`evidence:visit:${name}`);
    this.rows.evidence.push({
      id, ...this.evidenceBase, kind: 'visit', source: 'fused_location', basis: 'observed', status: 'present',
      placeId, sourceVersion: LOCATION, observedAt: at, deviceReceivedAt: new Date(at.getTime() + 2),
      receivedAt: new Date(at.getTime() + 3_000),
    });
    this.rows.visitObservations.push({ evidenceId: id, visitKind: kind, placeLink: 'direct', geofenceId });
  }

  visit(v: Visit, placeId: string, geofenceId: string) {
    this.zone(`${v.date}:enter`, 'geofence_enter', seoulTime(v.date, v.enter), placeId, geofenceId);
    this.zone(`${v.date}:exit`, 'geofence_exit', seoulTime(v.date, v.exit), placeId, geofenceId);
  }

  /** Odometer reading (Odometer.getCurrentDistanceDriven, Float km). Only changed values become rows. */
  odometer(name: string, at: Date, km: number) {
    const id = this.id(`evidence:odometer:${name}`);
    this.rows.evidence.push({
      id, ...this.evidenceBase, kind: 'vehicle_state', source: 'vehicle', basis: 'observed', status: 'present',
      deviceReceivedAt: at, receivedAt: new Date(at.getTime() + 2_000),
    });
    this.rows.vehicleStateReadings.push({ evidenceId: id, metric: 'odometer_km', valueNumber: km, unit: 'km' });
  }
}

// ── S2: unregistered car wash, found through a navigation destination ───

export const carWashScenario = {
  ref: 'carwash-accumulation-2026',
  subjectRef: 'synthetic-user-02',
  place: {
    key: 'carwash', name: '합성 세차장', address: '분당구 정자동', latitude: 37.3670, longitude: 127.1080,
    poiId: 'synthetic-poi-carwash', placeSource: 'intended',
  } satisfies PlaceSpec,
  /** First visit: route start 13:40, zone entry 14:05. */
  firstRoute: { date: '2026-04-18', start: '13:40', plannedDurationS: 1_380, plannedDistanceM: 9_200 },
  /** Visits about 5 weeks apart; the last one matches track B's mockup (2026-08-01 14:10 Seoul). */
  visits: [
    { date: '2026-04-18', enter: '14:05', exit: '14:35' },
    { date: '2026-05-24', enter: '14:00', exit: '14:30' },
    { date: '2026-06-27', enter: '13:50', exit: '14:25' },
    { date: '2026-08-01', enter: '14:10', exit: '14:40' },
  ] satisfies readonly Visit[],
} as const;

export function buildCarWashScenario(): ScenarioRows {
  const s = carWashScenario;
  const b = new Scenario(s.ref, s.subjectRef);
  const routeAt = seoulTime(s.firstRoute.date, s.firstRoute.start);
  // The place becomes known from the destination read right after the route starts.
  const placeId = b.place(s.place, new Date(routeAt.getTime() + 1_000));
  b.navigateTo('first', routeAt, placeId, s.place.name, s.firstRoute.plannedDurationS, s.firstRoute.plannedDistanceM);
  const geofenceId = b.geofence(s.place, placeId, new Date(routeAt.getTime() + 3_000));
  for (const v of s.visits) b.visit(v, placeId, geofenceId);
  return b.rows;
}

// ── S3: registered place (bookmark DEFAULT), visited once ──────────────

export const singleVisitScenario = {
  ref: 'registered-single-visit-2026',
  subjectRef: 'synthetic-user-03',
  place: {
    key: 'mart', name: '합성 단골 마트', address: '송파구 잠실동', latitude: 37.5110, longitude: 127.0980,
    poiId: 'synthetic-poi-mart', placeSource: 'registered',
  } satisfies PlaceSpec,
  bookmarkAt: { date: '2026-10-01', time: '09:00' },
  visit: { date: '2026-10-17', enter: '11:00', exit: '11:50' } satisfies Visit,
} as const;

export function buildSingleVisitScenario(): ScenarioRows {
  const s = singleVisitScenario;
  const b = new Scenario(s.ref, s.subjectRef);
  const at = seoulTime(s.bookmarkAt.date, s.bookmarkAt.time);
  const placeId = b.place(s.place, at);
  b.bookmarkList(at, placeId);
  const geofenceId = b.geofence(s.place, placeId, new Date(at.getTime() + 3_000));
  b.visit(s.visit, placeId, geofenceId);
  return b.rows;
}

// ── S4: maintenance shop visit with odometer readings ──────────────────

export const maintenanceScenario = {
  ref: 'maintenance-engine-oil-2026',
  subjectRef: 'synthetic-user-04',
  place: {
    key: 'shop', name: '합성 정비소', address: '강남구 대치동', latitude: 37.4940, longitude: 127.0630,
    poiId: 'synthetic-poi-shop', placeSource: 'intended', category: 'maintenance',
  } satisfies PlaceSpec,
  route: { date: '2026-05-09', start: '09:55', plannedDurationS: 1_500, plannedDistanceM: 11_800 },
  visit: { date: '2026-05-09', enter: '10:20', exit: '11:30' } satisfies Visit,
  /** Odometer at the visit and roughly monthly afterwards (about 1,300 km a month). */
  odometer: [
    { date: '2026-05-09', time: '10:20', km: 31_840.5 },
    { date: '2026-06-09', time: '08:10', km: 33_120.2 },
    { date: '2026-07-09', time: '08:05', km: 34_410.8 },
    { date: '2026-08-09', time: '08:12', km: 35_690.0 },
    { date: '2026-09-09', time: '08:03', km: 36_980.4 },
    { date: '2026-10-09', time: '08:07', km: 38_250.7 },
    { date: '2026-10-31', time: '18:40', km: 39_140.3 },
  ],
  /** Answer given after the visit; loaded with visit judgment because it points at the place_visit. */
  maintenanceAnswer: 'engine_oil',
  /** S7 (B5): the next shop visit after the routine was approved, again answered "engine oil". */
  revisit: { date: '2026-11-10', enter: '10:00', exit: '11:00', km: 39_520.0 },
  revisitJudgedAt: '2026-11-11T00:00:00+09:00',
} as const;

export function buildMaintenanceScenario(): ScenarioRows {
  const s = maintenanceScenario;
  const b = new Scenario(s.ref, s.subjectRef);
  const routeAt = seoulTime(s.route.date, s.route.start);
  const placeId = b.place(s.place, new Date(routeAt.getTime() + 1_000));
  b.navigateTo('shop', routeAt, placeId, s.place.name, s.route.plannedDurationS, s.route.plannedDistanceM);
  const geofenceId = b.geofence(s.place, placeId, new Date(routeAt.getTime() + 3_000));
  b.visit(s.visit, placeId, geofenceId);
  for (const r of s.odometer) b.odometer(r.date, seoulTime(r.date, r.time), r.km);
  return b.rows;
}

// ── S6: navigation destination set, then cancelled; no arrival ─────────

export const cancelledRouteScenario = {
  ref: 'route-cancelled-2026',
  subjectRef: 'synthetic-user-06',
  place: {
    key: 'restaurant', name: '합성 식당', address: '마포구 서교동', latitude: 37.5560, longitude: 126.9220,
    poiId: 'synthetic-poi-restaurant', placeSource: 'intended',
  } satisfies PlaceSpec,
  route: { date: '2026-10-24', start: '19:00', cancel: '19:06', plannedDurationS: 1_800, plannedDistanceM: 12_400 },
} as const;

export function buildCancelledRouteScenario(): ScenarioRows {
  const s = cancelledRouteScenario;
  const b = new Scenario(s.ref, s.subjectRef);
  const routeAt = seoulTime(s.route.date, s.route.start);
  const cancelAt = seoulTime(s.route.date, s.route.cancel);
  const placeId = b.place(s.place, new Date(routeAt.getTime() + 1_000));
  b.navigateTo('dinner', routeAt, placeId, s.place.name, s.route.plannedDurationS, s.route.plannedDistanceM);
  b.geofence(s.place, placeId, new Date(routeAt.getTime() + 3_000));
  b.intent('dinner:cancel', cancelAt, 'route_cancelled');
  // Reading the destination after cancelling returns an empty destination (empty strings, zero coordinates).
  b.intent('dinner:read-after-cancel', new Date(cancelAt.getTime() + 1_000), 'destination_read');
  return b.rows;
}

/**
 * S4's answer after the shop visit: "engine oil" was serviced. It points at the judged visit, so it is built from
 * the visit ID once visit judgment has run (see load-scenario-answers.ts).
 */
export function buildMaintenanceAnswer(visitId: string, which: 'first' | 'revisit' = 'first'): ScenarioRows {
  const s = maintenanceScenario;
  const b = new Scenario(s.ref, s.subjectRef);
  const id = b.id(which === 'first' ? 'evidence:answer:maintenance-item' : 'evidence:answer:maintenance-item:revisit');
  const visit = which === 'first' ? s.visit : s.revisit;
  const at = seoulTime(visit.date, visit.exit, 15);
  b.rows.evidence.push({
    id, subjectRef: s.subjectRef, ...SYNTHETIC, vehicleRef: `${s.subjectRef}-vehicle`, usageScope: 'allowed',
    scenarioRef: s.ref, deviceRef: `${s.subjectRef}-car-app`, kind: 'user_declaration', source: 'user',
    basis: 'user_confirmed', status: 'present', placeId: b.id(`place:${s.place.key}`), deviceReceivedAt: at,
    receivedAt: new Date(at.getTime() + 2_000),
  });
  b.rows.userDeclarations.push({
    evidenceId: id, declarationKey: 'maintenance_item_done', valueText: s.maintenanceAnswer, placeVisitId: visitId,
  });
  return b.rows;
}

/** S7: zone entry and exit at the same shop, with the odometer at arrival. Loaded after S4 is approved. */
export function buildMaintenanceRevisit(): ScenarioRows {
  const s = maintenanceScenario;
  const b = new Scenario(s.ref, s.subjectRef);
  const placeId = b.id(`place:${s.place.key}`);
  const geofenceId = b.id(`geofence:${s.place.key}`);
  b.visit(s.revisit, placeId, geofenceId);
  b.odometer(s.revisit.date, seoulTime(s.revisit.date, s.revisit.enter), s.revisit.km);
  return b.rows;
}

/** S2, S3, S4, S6 in load order. S1 is the commute scenario. */
export function buildCoreScenarios(): { ref: string; rows: ScenarioRows }[] {
  return [
    { ref: carWashScenario.ref, rows: buildCarWashScenario() },
    { ref: singleVisitScenario.ref, rows: buildSingleVisitScenario() },
    { ref: maintenanceScenario.ref, rows: buildMaintenanceScenario() },
    { ref: cancelledRouteScenario.ref, rows: buildCancelledRouteScenario() },
  ];
}
