// Accumulation judgment: long-cycle visit proposals and maintenance proposals (design v0.4 D6 and D12,
// core DB design v0.1 decisions A1–A4 on 2026-11-05). Pure function; reading and saving live in accumulation-store.ts.
//
// Long-cycle visits (D6)
// - Registered place (bookmark), visited at least once and not enough record yet → ask: "how often do you go?"
// - Unregistered place: 1–2 visits → nothing. 3 visits whose two intervals are within ±25% of each other → ask,
//   prefilled with the recorded interval.
// - 4 or more visits with every interval within ±25% of the median (one in four may be off when there are 4 or more
//   intervals, but only one between 0.6 and 2.25 times the median) → propose with the user's record as the threshold (A1).
//   Half or more within ±25% → ask, prefilled.
// - Many unregistered places repeating with few steady ones (sales, delivery) → none of them is proposed.
// - Visits within 3 days count as one (overnight stays). Thresholds outside 14–365 days are not proposed.
// - Home, office, sensitive, learning-excluded and maintenance places are left out (maintenance has its own rule).
// Maintenance (D12)
// - Maintenance place + latest visit answered "engine oil" → propose at once (A2) with the official threshold,
//   whichever of km or months comes first (A3). km becomes a date through the recent daily distance (A4).
// 'adjust' and 'continue' need an approved routine or a user-set interval; they come with step 5.

export const ACCUMULATION_METHOD_VERSION = 'accumulation-v2';
const DAY = 86_400_000;

export const accumulationRule = {
  sameVisitDays: 3,
  // Measured on the realistic history (2026-11-09): 0.3 proposed 40% more non-routines for the same hits on held-out users.
  tolerance: 0.25,
  minThresholdDays: 14,
  maxThresholdDays: 365,
  askAtUnregisteredVisits: 3,
  // Measured on the realistic history (2026-11-10): removed every false proposal for sales-like users, no change for the others.
  crowdedPlaces: 8,
  minSteadyShare: 0.25,
  historyAtVisits: 4,
  // Measured on the realistic history (2026-11-12): any one stray interval let a visit 5 days after the last one, or
  // 67 days into a 29-day habit, pass as steady. A habit strays a little early, or late up to one skipped visit (about
  // twice the interval, design T14). Chosen on seeds 1–30, checked on 31–90: confident proposals for irregular places
  // 20 → 11 of 90 users, regular users' confident proposals 143 → 139 (the 4 became questions, none missed). The
  // synthetic history has no skipped visits, so the 2.25 upper bound is our own judgment, not measured.
  maxStrayRatio: 2.25,
  minStrayRatio: 0.6,
  /** Choices on the ask card (D6): 2 weeks, 1 month, 3 months, or the user's own value. */
  askChoicesDays: [14, 30, 90],
} as const;

/** M6: official maintenance thresholds as code constants with their source. */
export const maintenanceThresholds = {
  engine_oil: {
    km: 15_000,
    months: 12,
    // 🚧 Model-specific owner's manuals still need checking; severe-condition intervals are out of the 1st prototype.
    source: '현대자동차 취급설명서 일반 조건',
  },
} as const;

export const dailyDistanceRule = { windowDays: 28, minReadings: 2 } as const;

export interface PlaceInput {
  placeId: string;
  name: string | null;
  category: string | null;
  sensitive: boolean;
  learningExcluded: boolean;
  /** Present with content in the latest bookmark list. */
  registered: boolean;
  registeredSlot: 'HOME' | 'OFFICE' | 'EV_CHARGING_STATION' | 'DEFAULT' | null;
}

export interface VisitInput {
  visitId: string;
  placeId: string;
  arrivedAt: Date;
  departedAt: Date | null;
  synthetic: boolean;
  vehicleRef?: string | null;
}

export interface MaintenanceAnswerInput {
  evidenceId: string;
  visitId: string;
  /** When the answer was given; answers after the judgment time are not used. */
  at?: Date;
  item: 'engine_oil' | 'tire' | 'other' | 'unknown';
  synthetic: boolean;
}

export interface OdometerInput { evidenceId: string; at: Date; km: number; synthetic: boolean; vehicleRef?: string | null }

export interface AccumulationInput {
  now: Date;
  places: PlaceInput[];
  visits: VisitInput[];
  answers: MaintenanceAnswerInput[];
  odometer: OdometerInput[];
}

export interface AccumulationDecision {
  routineKind: 'accumulation';
  mode: 'ask' | 'propose';
  placeId: string;
  placeName: string | null;
  registered: boolean;
  visitIds: string[];
  /** Visit bundles used for the intervals, oldest first. */
  visitCount: number;
  intervalsDays: number[];
  /** Recorded interval: the median, or the mean of the two intervals at 3 visits. Null for a registered place's ask. */
  recordedIntervalDays: number | null;
  thresholdSource: 'history' | null;
  firstVisitAt: Date;
  lastVisitAt: Date;
  /** First visit of the latest bundle: the baseline visit once approved. */
  lastVisitId: string;
  nextDueAt: Date | null;
  includesSynthetic: boolean;
}

export interface MaintenanceDecision {
  routineKind: 'maintenance';
  mode: 'propose';
  placeId: string;
  placeName: string | null;
  item: 'engine_oil';
  visitId: string;
  answerEvidenceId: string;
  baselineAt: Date;
  baselineOdometer: OdometerInput | null;
  latestOdometer: OdometerInput | null;
  kmSinceBaseline: number | null;
  dailyKm: number | null;
  dailyKmEvidenceIds: string[];
  dueByKmAt: Date | null;
  dueByTimeAt: Date;
  nextDueAt: Date;
  thresholdKm: number;
  thresholdMonths: number;
  thresholdSource: 'official';
  source: string;
  includesSynthetic: boolean;
}

export type Decision = AccumulationDecision | MaintenanceDecision;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const days = (from: Date, to: Date) => (to.getTime() - from.getTime()) / DAY;
const addDays = (at: Date, n: number) => new Date(at.getTime() + n * DAY);
const addMonths = (at: Date, n: number) => {
  const d = new Date(at);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d;
};

/** Visits within 3 days of the previous one form one bundle; the bundle keeps its first arrival. */
export function bundleVisits(visits: VisitInput[]): VisitInput[][] {
  const bundles: VisitInput[][] = [];
  for (const v of [...visits].sort((a, b) => a.arrivedAt.getTime() - b.arrivedAt.getTime())) {
    const last = bundles[bundles.length - 1];
    const prev = last?.[last.length - 1];
    if (prev && days(prev.arrivedAt, v.arrivedAt) <= accumulationRule.sameVisitDays) last.push(v);
    else bundles.push([v]);
  }
  return bundles;
}

const offCount = (intervals: number[], center: number) => intervals.filter((i) => Math.abs(i - center) > accumulationRule.tolerance * center).length;

function isSteady(intervals: number[], center: number) {
  const strays = intervals.filter((i) => Math.abs(i - center) > accumulationRule.tolerance * center);
  if (!strays.length) return true;
  const late = strays.every((i) => i >= center * accumulationRule.minStrayRatio && i <= center * accumulationRule.maxStrayRatio);
  return late && intervals.length >= 4 && strays.length <= Math.floor(intervals.length / 4);
}

/** Most intervals agree but too many stray to be sure: worth a question, not a proposal. */
const isMostlySteady = (intervals: number[], center: number) => offCount(intervals, center) <= Math.floor(intervals.length / 2);

const inRange = (d: number) => d >= accumulationRule.minThresholdDays && d <= accumulationRule.maxThresholdDays;

function excludedFromLongCycle(p: PlaceInput) {
  return p.sensitive || p.learningExcluded || p.category === 'home' || p.category === 'office'
    || p.category === 'maintenance' || p.registeredSlot === 'HOME' || p.registeredSlot === 'OFFICE';
}

export function judgeLongCycle(place: PlaceInput, visits: VisitInput[]): AccumulationDecision | null {
  if (excludedFromLongCycle(place) || visits.length === 0) return null;
  const bundles = bundleVisits(visits);
  const arrivals = bundles.map((b) => b[0].arrivedAt);
  const intervals = arrivals.slice(1).map((at, i) => Math.round(days(arrivals[i], at)));
  const lastVisitAt = bundles[bundles.length - 1][0].arrivedAt;
  const base = {
    routineKind: 'accumulation' as const, placeId: place.placeId, placeName: place.name, registered: place.registered,
    visitIds: visits.map((v) => v.visitId), visitCount: bundles.length, intervalsDays: intervals,
    firstVisitAt: arrivals[0], lastVisitAt, lastVisitId: bundles[bundles.length - 1][0].visitId,
    includesSynthetic: visits.some((v) => v.synthetic),
  };

  if (bundles.length >= accumulationRule.historyAtVisits) {
    const m = median(intervals);
    if (isSteady(intervals, m) && inRange(m)) {
      const interval = Math.round(m);
      return { ...base, mode: 'propose', recordedIntervalDays: interval, thresholdSource: 'history',
        nextDueAt: addDays(lastVisitAt, interval) };
    }
    if (isMostlySteady(intervals, m) && inRange(m)) {
      return { ...base, mode: 'ask', recordedIntervalDays: Math.round(m), thresholdSource: null, nextDueAt: null };
    }
  }
  if (!place.registered && bundles.length === accumulationRule.askAtUnregisteredVisits) {
    const [a, b] = intervals;
    const mean = Math.round((a + b) / 2);
    if (Math.max(a, b) <= Math.min(a, b) * (1 + accumulationRule.tolerance) && inRange(mean)) {
      return { ...base, mode: 'ask', recordedIntervalDays: mean, thresholdSource: null, nextDueAt: null };
    }
  }
  if (place.registered) {
    // Not enough steady record yet: ask how often (D6 "등록 장소 1회").
    return { ...base, mode: 'ask', recordedIntervalDays: null, thresholdSource: null, nextDueAt: null };
  }
  return null;
}

/** Recent daily distance (A4): readings in the last 28 days, or the whole history when there are fewer than 2. */
export function dailyDistance(odometer: OdometerInput[], now: Date) {
  const sorted = [...odometer].filter((r) => r.at <= now).sort((a, b) => a.at.getTime() - b.at.getTime());
  const recent = sorted.filter((r) => days(r.at, now) <= dailyDistanceRule.windowDays);
  const used = recent.length >= dailyDistanceRule.minReadings ? recent : sorted;
  if (used.length < 2) return null;
  const first = used[0];
  const last = used[used.length - 1];
  const span = days(first.at, last.at);
  if (span <= 0) return null;
  return { kmPerDay: (last.km - first.km) / span, evidenceIds: [first.evidenceId, last.evidenceId], latest: last };
}

export function judgeMaintenance(input: AccumulationInput, place: PlaceInput): MaintenanceDecision | null {
  if (place.category !== 'maintenance' || place.sensitive || place.learningExcluded) return null;
  // Only what happened before the judgment time counts (review #4).
  const answers = input.answers.filter((a) => !a.at || a.at <= input.now);
  const visits = input.visits.filter((v) => v.placeId === place.placeId && v.arrivedAt <= input.now)
    .sort((a, b) => b.arrivedAt.getTime() - a.arrivedAt.getTime());
  // The latest answered visit decides; answers other than engine oil give no proposal in the 1st prototype.
  const answered = visits.map((v) => ({ v, a: answers.find((a) => a.visitId === v.visitId) })).find((x) => x.a);
  if (!answered?.a || answered.a.item !== 'engine_oil') return null;
  const { v: visit, a: answer } = answered;
  const rule = maintenanceThresholds.engine_oil;
  // A user may drive more than one car; distance only means something on the car that was serviced.
  const odometer = input.odometer.filter((r) => r.at <= input.now
    && (!visit.vehicleRef || !r.vehicleRef || r.vehicleRef === visit.vehicleRef));

  // Odometer at the visit: the last reading from the day before arrival up to departure (or 6 hours after arrival).
  const until = visit.departedAt ?? new Date(visit.arrivedAt.getTime() + 6 * 3_600_000);
  const baselineOdometer = [...odometer]
    .filter((r) => r.at >= addDays(visit.arrivedAt, -1) && r.at <= until)
    .sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null;
  const daily = dailyDistance(odometer.filter((r) => r.at >= visit.arrivedAt || r === baselineOdometer), input.now);
  const latestOdometer = daily?.latest ?? baselineOdometer;
  const kmSinceBaseline = baselineOdometer && latestOdometer ? latestOdometer.km - baselineOdometer.km : null;

  const dueByTimeAt = addMonths(visit.arrivedAt, rule.months);
  let dueByKmAt: Date | null = null;
  if (baselineOdometer && latestOdometer && daily && daily.kmPerDay > 0) {
    const remaining = baselineOdometer.km + rule.km - latestOdometer.km;
    dueByKmAt = addDays(latestOdometer.at, Math.ceil(remaining / daily.kmPerDay));
  }
  const nextDueAt = dueByKmAt && dueByKmAt < dueByTimeAt ? dueByKmAt : dueByTimeAt;
  return {
    routineKind: 'maintenance', mode: 'propose', placeId: place.placeId, placeName: place.name, item: 'engine_oil',
    visitId: visit.visitId, answerEvidenceId: answer.evidenceId, baselineAt: visit.arrivedAt, baselineOdometer,
    latestOdometer, kmSinceBaseline, dailyKm: daily?.kmPerDay ?? null, dailyKmEvidenceIds: daily?.evidenceIds ?? [],
    dueByKmAt, dueByTimeAt, nextDueAt, thresholdKm: rule.km, thresholdMonths: rule.months, thresholdSource: 'official',
    source: rule.source,
    includesSynthetic: visit.synthetic || answer.synthetic || Boolean(baselineOdometer?.synthetic),
  };
}

/**
 * Someone who calls at many places in turn (sales, delivery) will show one place that looks steady by chance.
 * When many unregistered places repeat and few of them are steady, none of them is treated as a routine.
 */
function steadyByChance(input: AccumulationInput) {
  const repeated = input.places.filter((p) => !excludedFromLongCycle(p) && !p.registered).map((p) => {
    const arrivals = bundleVisits(input.visits.filter((v) => v.placeId === p.placeId && v.arrivedAt <= input.now)).map((b) => b[0].arrivedAt);
    return arrivals.slice(1).map((at, i) => Math.round(days(arrivals[i], at)));
  }).filter((intervals) => intervals.length + 1 >= accumulationRule.historyAtVisits);
  const steady = repeated.filter((intervals) => isSteady(intervals, median(intervals)) && inRange(median(intervals)));
  return repeated.length >= accumulationRule.crowdedPlaces && steady.length / repeated.length < accumulationRule.minSteadyShare;
}

export function judgeAccumulation(input: AccumulationInput): Decision[] {
  const decisions: Decision[] = [];
  const byChance = steadyByChance(input);
  for (const place of input.places) {
    const visits = input.visits.filter((v) => v.placeId === place.placeId && v.arrivedAt <= input.now);
    const maintenance = judgeMaintenance(input, place);
    if (maintenance) decisions.push(maintenance);
    const longCycle = byChance && !place.registered ? null : judgeLongCycle(place, visits);
    if (longCycle) decisions.push(longCycle);
  }
  return decisions;
}
