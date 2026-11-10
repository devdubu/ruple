// Months of personal history that no API can give us, built to look like a real, messy record
// (Vault "트랙 A 합성 이력 명세 v0.1 초안"). Unlike scenarios S1–S7 it is not made to be judged correctly.
// All numbers are our own judgment, not statistics. The same seed always gives the same history.
import { Scenario, type PlaceSpec } from './core-scenarios';
import { seoulTime } from './commute-scenario';
import type { ScenarioRows } from './load';

export const historyRule = {
  firstDay: '2026-03-16',
  lastDay: '2026-11-01',
  /** The judgment looks only at what happened before this day; the rest grades its predictions. */
  cutDay: '2026-09-07',
  missedEvent: 0.03,
  boundaryJitter: 0.02,
  /** Stays under this many minutes are drive-bys, not visits. */
  passByMaxMin: 5,
} as const;

/** Weekday public holidays in 2026 inside the history. */
const HOLIDAYS = new Set(['2026-05-05', '2026-05-25', '2026-06-03', '2026-08-17', '2026-09-24', '2026-09-25', '2026-10-05', '2026-10-09']);
const DAY = 86_400_000;

export type Persona = 'regular' | 'flexible' | 'irregular' | 'mover' | 'empty';
export const personas: Persona[] = ['regular', 'flexible', 'irregular', 'mover', 'empty'];

export interface TruthRoutine {
  kind: 'commute' | 'accumulation';
  placeId: string;
  /** True when a confident proposal is right. False when the honest answer is to ask or hold back. */
  firm: boolean;
  /** Actual departures after the cut, minutes after midnight in Seoul (commute). */
  departuresAfterCut: number[];
  /** Actual visit days after the cut (accumulation). */
  visitsAfterCut: Date[];
}

export interface History {
  subjectRef: string;
  persona: Persona;
  rows: ScenarioRows;
  routines: TruthRoutine[];
  /** Places the person only drove past. */
  passByPlaceIds: string[];
}

function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const isWorkday = (date: string) => ![0, 6].includes(weekday(date)) && !HOLIDAYS.has(date);

function daysOf() {
  const days: string[] = [];
  for (let d: string = historyRule.firstDay; d <= historyRule.lastDay; d = addDays(d, 1)) days.push(d);
  return days;
}

class World {
  readonly s: Scenario;
  private readonly next: () => number;
  private readonly zones = new Map<string, { placeId: string; geofenceId: string }>();
  private counter = 0;

  constructor(readonly subjectRef: string, seed: number) {
    this.s = new Scenario(`history:${subjectRef}`, subjectRef);
    this.next = random(seed);
  }

  chance(p: number) { return this.next() < p; }
  between(min: number, max: number) { return min + this.next() * (max - min); }
  normal(mean: number, sd: number) {
    const u = Math.max(this.next(), 1e-9);
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.next());
  }

  place(key: string, placeSource: PlaceSpec['placeSource'], index: number) {
    const spec: PlaceSpec = { key, name: `합성 ${key}`, address: `합성 주소 ${index}`, latitude: 37.3 + index * 0.003,
      longitude: 127.0 + index * 0.003, poiId: `synthetic-${key}`, placeSource };
    const at = seoulTime(historyRule.firstDay, '06:00');
    const placeId = this.s.place(spec, at);
    this.zones.set(key, { placeId, geofenceId: this.s.geofence(spec, placeId, at) });
    return placeId;
  }

  private zone(kind: 'geofence_enter' | 'geofence_exit', key: string, at: Date) {
    if (this.chance(historyRule.missedEvent)) return;
    const { placeId, geofenceId } = this.zones.get(key) as { placeId: string; geofenceId: string };
    this.counter += 1;
    this.s.zone(`${key}:${this.counter}`, kind, at, placeId, geofenceId);
  }

  enter(key: string, at: Date) { this.zone('geofence_enter', key, at); }

  /** Leaving a zone sometimes shows a quick exit and return at the boundary first. */
  exit(key: string, at: Date) {
    if (this.chance(historyRule.boundaryJitter)) {
      this.zone('geofence_exit', key, new Date(at.getTime() - 2 * 60_000));
      this.zone('geofence_enter', key, new Date(at.getTime() - 60_000));
    }
    this.zone('geofence_exit', key, at);
  }

  stay(key: string, date: string, startMin: number, minutes: number, navigate: boolean) {
    const at = seoulTime(date, '00:00', Math.round(startMin));
    if (navigate) {
      this.counter += 1;
      const { placeId } = this.zones.get(key) as { placeId: string };
      this.s.navigateTo(`${key}:${this.counter}`, new Date(at.getTime() - 20 * 60_000), placeId, `합성 ${key}`, 1_200, 12_000);
    }
    this.enter(key, at);
    this.exit(key, new Date(at.getTime() + minutes * 60_000));
  }
}

const CUT = seoulTime(historyRule.cutDay, '00:00');

/** Weekday commutes. Returns the departures after the cut. */
function commute(w: World, meanMin: number, sdMin: number, skip: number, offices: string[] = ['office']) {
  const vacationStart = addDays(historyRule.firstDay, Math.floor(w.between(30, 200)));
  const departures: number[] = [];
  for (const date of daysOf()) {
    const onVacation = date >= vacationStart && date <= addDays(vacationStart, 6);
    if (!isWorkday(date) || onVacation || w.chance(skip)) continue;
    const start = Math.round(w.normal(meanMin, sdMin));
    const leave = seoulTime(date, '00:00', start);
    if (leave >= CUT) departures.push(start);
    const travel = Math.round(w.normal(32, 6));
    const office = offices[Math.floor(w.between(0, offices.length))];
    w.exit('home', leave);
    w.enter(office, new Date(leave.getTime() + travel * 60_000));
    const back = seoulTime(date, '00:00', Math.round(w.normal(18 * 60 + 40, 35)));
    w.exit(office, back);
    w.enter('home', new Date(back.getTime() + travel * 60_000));
  }
  return departures;
}

/** Visits with the given gaps in days. Returns those after the cut. */
function cycle(w: World, key: string, gaps: () => number) {
  const after: Date[] = [];
  let date = addDays(historyRule.firstDay, Math.floor(w.between(0, 20)));
  while (date <= historyRule.lastDay) {
    const start = w.normal(14 * 60, 120);
    const at = seoulTime(date, '00:00', Math.round(start));
    if (at >= CUT) after.push(at);
    w.stay(key, date, start, Math.round(w.between(20, 70)), w.chance(0.5));
    date = addDays(date, Math.max(1, Math.round(gaps())));
  }
  return after;
}

function passBy(w: World, key: string, perWeek: number) {
  for (const date of daysOf()) {
    if (w.chance(perWeek / 7)) w.stay(key, date, w.between(8 * 60, 20 * 60), Math.round(w.between(1, historyRule.passByMaxMin - 1)), false);
  }
}

export function buildHistory(persona: Persona, seed: number): History {
  const subjectRef = `synthetic-q-${persona}-${seed}`;
  const w = new World(subjectRef, seed * 7919 + persona.length);
  const setup = seoulTime(historyRule.firstDay, '07:00');
  const routines: TruthRoutine[] = [];
  const passByPlaceIds: string[] = [];
  const truth = (kind: TruthRoutine['kind'], placeId: string, firm: boolean, departuresAfterCut: number[], visitsAfterCut: Date[]) =>
    routines.push({ kind, placeId, firm, departuresAfterCut, visitsAfterCut });

  if (persona === 'empty') {
    w.s.bookmarks(setup, [{ category: 'HOME', placeId: null }, { category: 'OFFICE', placeId: null }]);
    return { subjectRef, persona, rows: w.s.rows, routines, passByPlaceIds };
  }
  const home = w.place('home', 'registered', 1);
  if (persona === 'regular' || persona === 'flexible') {
    const office = w.place('office', 'registered', 2);
    w.s.bookmarks(setup, [{ category: 'HOME', placeId: home }, { category: 'OFFICE', placeId: office }]);
    const departures = persona === 'regular' ? commute(w, 8 * 60 + 5, 6, 0.1) : commute(w, 9 * 60, 40, 0.3);
    truth('commute', office, persona === 'regular', departures, []);
    if (persona === 'regular') {
      const wash = w.place('carwash', 'intended', 3);
      let longGap = true;
      const after = cycle(w, 'carwash', () => {
        if (longGap && w.chance(0.15)) { longGap = false; return w.between(46, 60); }
        return w.normal(35, 7);
      });
      truth('accumulation', wash, true, [], after);
    }
    passByPlaceIds.push(w.place('crossroad', 'intended', 4));
    passBy(w, 'crossroad', 2);
  }
  if (persona === 'irregular') {
    w.s.bookmarks(setup, [{ category: 'HOME', placeId: home }, { category: 'OFFICE', placeId: null }]);
    const wash = w.place('carwash', 'intended', 2);
    truth('accumulation', wash, false, [], cycle(w, 'carwash', () => w.between(15, 80)));
    const mart = w.place('mart', 'intended', 3);
    truth('accumulation', mart, false, [], cycle(w, 'mart', () => w.between(5, 40)));
  }
  if (persona === 'mover') {
    w.s.bookmarks(setup, [{ category: 'HOME', placeId: home }, { category: 'OFFICE', placeId: null }]);
    const clients = Array.from({ length: 30 }, (_, i) => `client${i}`);
    clients.forEach((key, i) => w.place(key, 'intended', i + 2));
    for (const date of daysOf()) {
      if (!isWorkday(date)) continue;
      const count = Math.floor(w.between(1, 4));
      for (let i = 0; i < count; i += 1) {
        w.stay(clients[Math.floor(w.between(0, clients.length))], date, 9 * 60 + i * 150 + w.between(0, 60), Math.round(w.between(30, 90)), w.chance(0.7));
      }
    }
  }
  return { subjectRef, persona, rows: w.s.rows, routines, passByPlaceIds };
}

export const historyCut = CUT;
