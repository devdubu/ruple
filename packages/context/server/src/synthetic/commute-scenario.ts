import { stableId } from '../ids';
import { emptyRows, type ScenarioRows } from './load';

// Synthetic commute scenario for the track A commute slice (Vault design note C1–C3, 2026-11-04).
// One synthetic user, registered HOME/OFFICE, 4 weeks of weekdays (2026-10-05 to 2026-10-30).
// Places are public landmarks used in the 2026-11-02 emulator measurement, not anyone's real home.

export const commuteScenario = {
  ref: 'commute-basic-2026-10',
  subjectRef: 'synthetic-user-01',
  vehicleRef: 'synthetic-vehicle-01',
  deviceRef: 'synthetic-car-app-01',
  // Addresses follow the short SDK form measured on 2026-11-02 (DestinationInfo.address "수정구 시흥동").
  home: { name: '합성 집(서울시청)', address: '중구 태평로1가', latitude: 37.5665, longitude: 126.978,
    poiId: 'synthetic-poi-home', category: 'home' },
  office: { name: '합성 회사(42dot 판교)', address: '수정구 시흥동', latitude: 37.4129, longitude: 127.0938,
    poiId: 'synthetic-poi-office', category: 'office' },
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

export { stableId };

const SEOUL_OFFSET_H = 9;
export const SYNTHETIC = { dataMode: 'test', dataOrigin: 'synthetic_seed' } as const;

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

export function buildCommuteScenario(): ScenarioRows {
  const s = commuteScenario;
  const common = { subjectRef: s.subjectRef, ...SYNTHETIC };
  const setupAt = seoulTime(s.firstDay, '07:00');
  const homeId = stableId(`${s.ref}:place:home`);
  const officeId = stableId(`${s.ref}:place:office`);

  const registeredPlace = (id: string, p: typeof s.home | typeof s.office) => ({
    id, ...common, usageScope: 'allowed', name: p.name, address: p.address, latitude: p.latitude,
    longitude: p.longitude, poiId: p.poiId, poiProvider: 'synthetic', placeSource: 'registered',
    category: p.category, categorySource: 'rule', sensitive: false, createdAt: setupAt,
  });
  const places: ScenarioRows['places'] = [registeredPlace(homeId, s.home), registeredPlace(officeId, s.office)];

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
  const evidenceRows: ScenarioRows['evidence'] = [{
    id: bookmarkId, ...evidenceBase, kind: 'bookmark_list', source: 'navihelper', basis: 'registered',
    sourceVersion: 'NaviHelper 3.0.5', receivedAt: new Date(setupAt.getTime() + 2_000),
    deviceReceivedAt: setupAt,
  }];
  const placeListItems: ScenarioRows['placeListItems'] = [
    { evidenceId: bookmarkId, position: 0, category: 'HOME', hasContent: true, placeId: homeId },
    { evidenceId: bookmarkId, position: 1, category: 'OFFICE', hasContent: true, placeId: officeId },
  ];

  // Proximity alerts: home exit -> office enter -> office exit -> home enter on each commute day.
  const visitObservations: ScenarioRows['visitObservations'] = [];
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

  return { ...emptyRows(), places, geofences, evidence: evidenceRows, placeListItems, visitObservations };
}
