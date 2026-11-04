import { createHash } from 'node:crypto';
import type {
  evidence, geofence, place, placeListItem, visitObservation,
} from '../db/schema';

// Synthetic commute scenario for the track A commute slice (Vault design note C1–C3, 2026-11-04).
// One synthetic user, registered HOME/OFFICE, 4 weeks of weekdays (2026-10-05 to 2026-10-30).
// Places are public landmarks used in the 2026-11-02 emulator measurement, not anyone's real home.

export const commuteScenario = {
  ref: 'commute-basic-2026-10',
  subjectRef: 'synthetic-user-01',
  vehicleRef: 'synthetic-vehicle-01',
  deviceRef: 'synthetic-car-app-01',
  home: { name: '합성 집(서울시청)', latitude: 37.5665, longitude: 126.978, poiId: 'synthetic-poi-home' },
  office: { name: '합성 회사(42dot 판교)', latitude: 37.4129, longitude: 127.0938, poiId: 'synthetic-poi-office' },
  geofenceRadiusM: 150,
  firstDay: '2026-10-05',
  lastDay: '2026-10-30',
  /** Days without any trip: vacation 10/09, 10/23 and remote work 10/14. */
  daysOff: ['2026-10-09', '2026-10-14', '2026-10-23'],
  /** Late departure day and its home exit time (Seoul). */
  lateDay: { date: '2026-10-20', homeExit: '09:20' },
  /** Usual home exit time (Seoul) and per-day offsets in minutes for the 16 regular commute days. */
  usualHomeExit: '08:05',
  departureOffsetsMin: [-10, 4, -8, 1, -6, 9, -5, 0, 2, -4, 6, -3, 8, -2, 3, -1],
  travelMin: [35, 37, 33, 36, 34],
  usualOfficeExit: '18:30',
} as const;

const SEOUL_OFFSET_H = 9;
const DATA = { dataMode: 'test', dataOrigin: 'synthetic_seed' } as const;

/** Stable UUID derived from a name, so reloading the scenario does not duplicate rows. */
export function stableId(name: string): string {
  const hex = createHash('sha1').update(`ruple-context:${name}`).digest('hex').slice(0, 32).split('');
  hex[12] = '5';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** Seoul local date and HH:MM to a UTC Date. */
export function seoulTime(date: string, hhmm: string, plusMin = 0): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh - SEOUL_OFFSET_H, mm + plusMin));
}

function weekdays(first: string, last: string): string[] {
  const days: string[] = [];
  for (let t = new Date(`${first}T00:00:00Z`); t <= new Date(`${last}T00:00:00Z`); t = new Date(t.getTime() + 86_400_000)) {
    const dow = t.getUTCDay();
    if (dow !== 0 && dow !== 6) days.push(t.toISOString().slice(0, 10));
  }
  return days;
}

export function commuteDays(): string[] {
  const off = new Set<string>(commuteScenario.daysOff);
  return weekdays(commuteScenario.firstDay, commuteScenario.lastDay).filter((day) => !off.has(day));
}

export interface CommuteScenarioRows {
  places: (typeof place.$inferInsert)[];
  geofences: (typeof geofence.$inferInsert)[];
  evidence: (typeof evidence.$inferInsert)[];
  placeListItems: (typeof placeListItem.$inferInsert)[];
  visitObservations: (typeof visitObservation.$inferInsert)[];
}

export function buildCommuteScenario(): CommuteScenarioRows {
  const s = commuteScenario;
  const common = { subjectRef: s.subjectRef, ...DATA };
  const setupAt = seoulTime(s.firstDay, '07:00');
  const homeId = stableId(`${s.ref}:place:home`);
  const officeId = stableId(`${s.ref}:place:office`);

  const places: CommuteScenarioRows['places'] = [
    { id: homeId, ...common, usageScope: 'allowed', name: s.home.name, latitude: s.home.latitude,
      longitude: s.home.longitude, poiId: s.home.poiId, poiProvider: 'synthetic', createdAt: setupAt },
    { id: officeId, ...common, usageScope: 'allowed', name: s.office.name, latitude: s.office.latitude,
      longitude: s.office.longitude, poiId: s.office.poiId, poiProvider: 'synthetic', createdAt: setupAt },
  ];

  const fence = (key: 'home' | 'office', placeId: string) => ({
    id: stableId(`${s.ref}:geofence:${key}`), ...common, placeId,
    latitude: s[key].latitude, longitude: s[key].longitude, radiusM: s.geofenceRadiusM,
    alertRef: `synthetic-alert-${key}`, requestedAt: setupAt, registeredAt: new Date(setupAt.getTime() + 5_000),
  });
  const geofences = [fence('home', homeId), fence('office', officeId)];

  const evidenceBase = {
    ...common, vehicleRef: s.vehicleRef, usageScope: 'allowed', status: 'present',
    scenarioRef: s.ref, deviceRef: s.deviceRef,
  } as const;

  // Bookmark list received once before the first trip: HOME and OFFICE registered.
  const bookmarkId = stableId(`${s.ref}:evidence:bookmark`);
  const evidenceRows: CommuteScenarioRows['evidence'] = [{
    id: bookmarkId, ...evidenceBase, kind: 'bookmark_list', source: 'navihelper', basis: 'registered',
    sourceVersion: 'NaviHelper 3.0.5', receivedAt: new Date(setupAt.getTime() + 2_000),
    deviceReceivedAt: setupAt,
  }];
  const placeListItems: CommuteScenarioRows['placeListItems'] = [
    { evidenceId: bookmarkId, position: 0, category: 'HOME', hasContent: true, placeId: homeId },
    { evidenceId: bookmarkId, position: 1, category: 'OFFICE', hasContent: true, placeId: officeId },
  ];

  // Proximity alerts: home exit -> office enter -> office exit -> home enter on each commute day.
  const visitObservations: CommuteScenarioRows['visitObservations'] = [];
  const visit = (day: string, seq: number, kind: 'geofence_exit' | 'geofence_enter', key: 'home' | 'office', at: Date) => {
    const id = stableId(`${s.ref}:evidence:visit:${day}:${seq}`);
    evidenceRows.push({
      id, ...evidenceBase, kind: 'visit', source: 'fused_location', basis: 'observed',
      placeId: key === 'home' ? homeId : officeId, sourceVersion: 'FusedLocation 1.1.3',
      observedAt: at, deviceReceivedAt: new Date(at.getTime() + 2), receivedAt: new Date(at.getTime() + 3_000),
    });
    visitObservations.push({
      evidenceId: id, visitKind: kind, placeLink: 'direct',
      geofenceId: key === 'home' ? geofences[0].id : geofences[1].id,
    });
  };

  let regular = 0;
  commuteDays().forEach((day, i) => {
    const late = day === s.lateDay.date;
    const homeExit = late
      ? seoulTime(day, s.lateDay.homeExit)
      : seoulTime(day, s.usualHomeExit, s.departureOffsetsMin[regular++]);
    const travel = s.travelMin[i % s.travelMin.length];
    const officeExit = seoulTime(day, s.usualOfficeExit, s.departureOffsetsMin[i % s.departureOffsetsMin.length]);
    visit(day, 1, 'geofence_exit', 'home', homeExit);
    visit(day, 2, 'geofence_enter', 'office', new Date(homeExit.getTime() + travel * 60_000));
    visit(day, 3, 'geofence_exit', 'office', officeExit);
    visit(day, 4, 'geofence_enter', 'home', new Date(officeExit.getTime() + travel * 60_000));
  });

  return { places, geofences, evidence: evidenceRows, placeListItems, visitObservations };
}
