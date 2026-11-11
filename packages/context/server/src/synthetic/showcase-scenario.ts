import type { DataMode } from '../runtime-types';
import { visitIdFor } from '../visit/visit-store';
import { SYNTHETIC, seoulTime } from './commute-scenario';
import { Scenario, type PlaceSpec } from './core-scenarios';
import { emptyRows, type ScenarioRows } from './load';

// Showcase user for screen work: one synthetic user whose 추천 screen shows every card kind at once
// (commute, interval visit, interval question, engine oil, maintenance place check, vehicle values).
// Evidence goes in through the scenario builder and the real judgment code makes the proposals (load-showcase.ts),
// so the screens show what the service would say. Test-mode synthetic data only; places are public landmarks or
// generic names, not anyone's real place.

export const showcaseScenario = {
  ref: 'showcase-2026-11',
  subjectRef: 'showcase-user-01',
  /** Judgment clock: the Monday after the last commute week. Place checks and vehicle values use the real clock. */
  judgedAt: '2026-11-10T00:00:00+09:00',
  places: {
    home: { key: 'home', name: '우리집', address: '중구 태평로1가', latitude: 37.5665, longitude: 126.978, poiId: 'showcase-poi-home', placeSource: 'registered', category: 'home' },
    office: { key: 'office', name: '회사', address: '수정구 시흥동', latitude: 37.4129, longitude: 127.0938, poiId: 'showcase-poi-office', placeSource: 'registered', category: 'office' },
    mart: { key: 'mart', name: '동네 마트', address: '송파구 잠실동', latitude: 37.511, longitude: 127.098, poiId: 'showcase-poi-mart', placeSource: 'registered' },
    carwash: { key: 'carwash', name: '손세차장', address: '분당구 정자동', latitude: 37.367, longitude: 127.108, poiId: 'showcase-poi-carwash', placeSource: 'intended' },
    shop: { key: 'shop', name: '동네 정비소', address: '강남구 대치동', latitude: 37.494, longitude: 127.063, poiId: 'showcase-poi-shop', placeSource: 'intended', category: 'maintenance' },
    tire: { key: 'tire', name: '타이어 가게', address: '분당구 수내동', latitude: 37.378, longitude: 127.115, poiId: 'showcase-poi-tire', placeSource: 'intended', category: 'maintenance' },
  } satisfies Record<string, PlaceSpec>,
  commute: { first: '2026-10-13', last: '2026-11-07', daysOff: ['2026-10-23', '2026-11-03'], leaveHome: '07:50', leaveOffice: '18:20' },
  /** Every four weeks on Saturday mornings: an interval proposal. */
  carwashVisits: ['2026-07-11', '2026-08-08', '2026-09-05', '2026-10-03', '2026-10-31'],
  /** One visit only: too few to guess an interval, so the card asks. */
  martVisit: '2026-10-25',
  /** Engine oil at the shop in June, then roughly monthly odometer readings. */
  shopVisit: { date: '2026-06-13', enter: '10:20', exit: '11:30' },
  odometer: [['2026-06-13', '10:20', 28_410.2], ['2026-07-13', '08:05', 29_650.8], ['2026-08-13', '08:02', 30_880.1],
    ['2026-09-13', '08:10', 32_140.6], ['2026-10-13', '07:58', 33_390.4], ['2026-11-07', '18:30', 34_420.9]] as const,
  /** Visited and not answered: the place check asks what was done while the visit is within 14 days. */
  tireVisit: { date: '2026-11-07', enter: '15:00', exit: '15:40' },
} as const;

type Key = keyof typeof showcaseScenario.places;
const OFFSETS_MIN = [-6, 3, -2, 5, 0, -4, 7, -1, 2, -5, 4, 1, -3, 6, 0, -2, 3, -7];

function weekdays(first: string, last: string): string[] {
  const days: string[] = [];
  for (let t = new Date(`${first}T00:00:00Z`); t <= new Date(`${last}T00:00:00Z`); t = new Date(t.getTime() + 86_400_000)) {
    if (t.getUTCDay() !== 0 && t.getUTCDay() !== 6) days.push(t.toISOString().slice(0, 10));
  }
  return days;
}

export function showcasePlaceId(key: Key) {
  return new Scenario(showcaseScenario.ref, showcaseScenario.subjectRef).id(`place:${key}`);
}

export function buildShowcaseScenario(): ScenarioRows {
  const s = showcaseScenario;
  const b = new Scenario(s.ref, s.subjectRef);
  const setup = seoulTime('2026-06-01', '09:00');
  const id = {} as Record<Key, string>;
  const fence = {} as Record<Key, string>;
  for (const key of ['home', 'office', 'mart'] as const) {
    id[key] = b.place(s.places[key], setup);
    fence[key] = b.geofence(s.places[key], id[key], new Date(setup.getTime() + 3_000));
  }
  b.bookmarks(setup, [{ category: 'HOME', placeId: id.home }, { category: 'OFFICE', placeId: id.office }, { category: 'DEFAULT', placeId: id.mart }]);

  // A place found from a navigation destination, the way an unregistered place becomes known.
  const intended = (key: Key, date: string, time: string, durationS: number, distanceM: number) => {
    const at = seoulTime(date, time);
    id[key] = b.place(s.places[key], new Date(at.getTime() + 1_000));
    b.navigateTo(`${key}:first`, at, id[key], s.places[key].name, durationS, distanceM);
    fence[key] = b.geofence(s.places[key], id[key], new Date(at.getTime() + 3_000));
  };
  // Zone names carry the place key, so two places on one day never share an evidence ID.
  const zone = (key: Key, date: string, kind: 'geofence_enter' | 'geofence_exit', at: Date) =>
    b.zone(`${key}:${date}:${kind === 'geofence_enter' ? 'enter' : 'exit'}`, kind, at, id[key], fence[key]);
  const stay = (key: Key, date: string, enter: string, exit: string) => {
    zone(key, date, 'geofence_enter', seoulTime(date, enter));
    zone(key, date, 'geofence_exit', seoulTime(date, exit));
  };

  const off = new Set<string>(s.commute.daysOff);
  weekdays(s.commute.first, s.commute.last).filter((day) => !off.has(day)).forEach((day, n) => {
    const leave = seoulTime(day, s.commute.leaveHome, OFFSETS_MIN[n % OFFSETS_MIN.length]);
    const back = seoulTime(day, s.commute.leaveOffice, OFFSETS_MIN[(n + 3) % OFFSETS_MIN.length]);
    zone('home', day, 'geofence_exit', leave);
    zone('office', day, 'geofence_enter', new Date(leave.getTime() + (38 + (n % 4)) * 60_000));
    zone('office', day, 'geofence_exit', back);
    zone('home', day, 'geofence_enter', new Date(back.getTime() + 42 * 60_000));
  });

  intended('carwash', s.carwashVisits[0], '09:40', 1_200, 8_400);
  for (const date of s.carwashVisits) stay('carwash', date, '10:05', '10:40');
  stay('mart', s.martVisit, '11:00', '11:45');
  intended('shop', s.shopVisit.date, '09:50', 1_500, 11_800);
  stay('shop', s.shopVisit.date, s.shopVisit.enter, s.shopVisit.exit);
  for (const [date, time, km] of s.odometer) b.odometer(date, seoulTime(date, time), km);
  intended('tire', s.tireVisit.date, '14:40', 900, 5_200);
  stay('tire', s.tireVisit.date, s.tireVisit.enter, s.tireVisit.exit);
  return b.rows;
}

function evidenceBase(at: Date) {
  const s = showcaseScenario;
  return {
    subjectRef: s.subjectRef, ...SYNTHETIC, vehicleRef: `${s.subjectRef}-vehicle`, usageScope: 'allowed', scenarioRef: s.ref,
    deviceRef: `${s.subjectRef}-car-app`, status: 'present', deviceReceivedAt: at, receivedAt: new Date(at.getTime() + 2_000),
  } as const;
}

/** "Engine oil" answered after the June shop visit. It points at the judged visit, so load it after visit judgment. */
export function buildShowcaseAnswer(dataMode: DataMode = 'test'): ScenarioRows {
  const s = showcaseScenario;
  const rows = emptyRows();
  const evidenceId = new Scenario(s.ref, s.subjectRef).id('evidence:answer:engine-oil');
  const shopId = showcasePlaceId('shop');
  rows.evidence.push({ id: evidenceId, ...evidenceBase(seoulTime(s.shopVisit.date, s.shopVisit.exit, 15)), kind: 'user_declaration',
    source: 'user', basis: 'user_confirmed', placeId: shopId });
  const placeVisitId = visitIdFor(s.subjectRef, dataMode, { placeId: shopId, arrivedAt: seoulTime(s.shopVisit.date, s.shopVisit.enter) });
  rows.userDeclarations.push({ evidenceId, declarationKey: 'maintenance_item_done', valueText: 'engine_oil', placeVisitId });
  return rows;
}

/** Car values received a few minutes before `now`, so the briefing shows them as current. */
export function buildShowcaseVehicleNow(now: Date): ScenarioRows {
  const s = showcaseScenario;
  const rows = emptyRows();
  const at = new Date(now.getTime() - 10 * 60_000);
  const values: [string, number | null, string | null, string | null][] = [
    ['fuel_percent', 38, null, 'percent'], ['range_remaining_m', 412_000, null, 'm'],
    ['cabin_temperature_c', 21, null, 'celsius'], ['door_lock', null, 'LOCKED', null],
  ];
  for (const [metric, valueNumber, valueText, unit] of values) {
    const evidenceId = new Scenario(s.ref, s.subjectRef).id(`evidence:vehicle-now:${metric}`);
    rows.evidence.push({ id: evidenceId, ...evidenceBase(at), kind: 'vehicle_state', source: 'vehicle', basis: 'observed' });
    rows.vehicleStateReadings.push({ evidenceId, metric, valueNumber, valueText, unit });
  }
  return rows;
}
