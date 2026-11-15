// Commute proposal judgment (pure function, no DB).
// Rules: Vault design v0.4 D5 (decided 2026-10-31) with departure source C2 (2026-11-04).
//   - Window: the 28 days before `now`. Weekdays only (Seoul).
//   - Weekdays (2026-11-12): read from the last 56 days, not 28. A weekday is left out when it came round at least 4
//     times, public holidays not counted, and the user commuted on at most a quarter of them. Too few samples keep the
//     weekday. Dropping a real weekday costs more than keeping a spare one: measured on the realistic history, 28 days
//     with "fewer than half" dropped a weekday for 4 of 30 regular commuters (a holiday week plus missed days).
//   - Departure: 1) last exit from another place before the office arrival that day,
//                2) arrival minus trip duration when the arrival carries one.
//   - Commute day: weekday with a morning office arrival whose departure is 05:00–11:00 (Seoul).
//     An arrival before 12:00 without a known departure still counts as an observed day.
//   - Time criterion: departures within ±20 min of the median on ≥ 70 % (rounded up) of observed days. Was ±30 until
//     2026-11-12: on the realistic history it let 13 of 90 flexible workers (departures spread about ±40 min) get a
//     fixed time. ±20 removed all of them and changed nothing for the 90 regular commuters (seeds 1–90).
//   - Registered office: 0–2 days → confirm proposal; ≥ 3 days and criterion → timed proposal;
//     ≥ 3 days without criterion → confirm proposal.
//   - No registered office: ≥ 5 distinct weekdays to the same place and criterion → timed proposal.
//   - Confidence: matched days ≥ 8 "frequent", 5–7 "sometimes", otherwise none.
//   - Leaving home (2026-11-13, behind a switch until track B takes `state.when`, proposal P1): when no time can be
//     proposed but the user left the registered home on ≥ 70 % (rounded up) of the observed days, the confirm card
//     also offers "when you leave home" between the earliest and latest of those departures, 30 min either side,
//     rounded out to 10 min and kept inside 05:00–11:00. The margin is our own judgment. Needs the same minimum days
//     as a timed proposal, and a registered home: the trigger is leaving that place.

import { KOREAN_PUBLIC_HOLIDAYS } from '../calendar/holidays';

export const COMMUTE_METHOD_VERSION = 'commute-d5-c2-v2';

const SEOUL_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
export const commuteRule = {
  windowDays: 28,
  departureStartMin: 5 * 60,
  departureEndMin: 11 * 60,
  arrivalLatestMin: 12 * 60,
  toleranceMin: 20,
  matchRatio: 0.7,
  registeredMinDays: 3,
  unregisteredMinDays: 5,
  frequentDays: 8,
  sometimesDays: 5,
  weekdayWindowDays: 56,
  weekdayMinSamples: 4,
  weekdayMaxShareToDrop: 0.25,
  leavingMarginMin: 30,
  leavingRoundMin: 10,
} as const;

export const ALL_WEEKDAYS = [1, 2, 3, 4, 5] as const;

export interface VisitInput {
  evidenceId: string;
  placeId: string;
  kind: 'geofence_enter' | 'geofence_exit' | 'nav_arrival';
  at: Date;
  tripDurationS?: number | null;
  synthetic: boolean;
}

export interface CommuteInput {
  now: Date;
  /** Registered places from the latest bookmark list. */
  registered: { homePlaceId?: string; officePlaceId?: string; evidenceId?: string; synthetic?: boolean };
  visits: VisitInput[];
  /** Seoul dates that are not working days; defaults to the public holiday list. */
  holidays?: ReadonlySet<string>;
}

export interface CommuteOptions {
  /** Offer "when you leave home" on confirm cards. Off until track B accepts the condition (proposal P1). */
  leaving?: boolean;
}

/** "When you leave this place, on these weekdays, between these times." `observed` is the first and last departure. */
export interface Leaving { placeId: string; between: [string, string]; observed: [string, string]; days: number }

export type DepartureMethod = 'home_exit' | 'arrival_minus_trip';

export interface CommuteDay {
  date: string;
  arrivalEvidenceId: string;
  departureEvidenceId?: string;
  /** The place the user left, for a home exit. */
  departurePlaceId?: string;
  departureMin?: number;
  method?: DepartureMethod;
}

export interface CommuteDecision {
  outcome: 'timed_proposal' | 'confirm_proposal' | 'observing';
  placeId?: string;
  registered: boolean;
  departure?: string;
  /** ISO weekdays (1 = Monday) the user commutes on, learned from the window. */
  weekdays: number[];
  observedDays: number;
  timedDays: number;
  matchedDays: number;
  requiredDays: number;
  confidence?: 'frequent' | 'sometimes';
  /** On a confirm proposal: the user leaves home regularly, so the routine can start then (CommuteOptions.leaving). */
  leaving?: Leaving;
  windowStart: Date;
  windowEnd: Date;
  days: CommuteDay[];
  evidenceIds: string[];
  includesSynthetic: boolean;
  /** Set when the departure comes only from the days after the user turned down an earlier time (commute-store). */
  sinceRejection?: { days: number; matchedDays: number; toleranceMin: number };
}

export const seoulDate = (at: Date) => new Date(at.getTime() + SEOUL_OFFSET_MS).toISOString().slice(0, 10);
const seoulMinutes = (at: Date) => {
  const local = new Date(at.getTime() + SEOUL_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
};
const isWeekday = (date: string) => ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
export const formatMinutes = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Commute days to one target place inside the window. */
export function collectCommuteDays(visits: VisitInput[], targetPlaceId: string): CommuteDay[] {
  const byDate = new Map<string, VisitInput[]>();
  for (const visit of [...visits].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const date = seoulDate(visit.at);
    byDate.set(date, [...(byDate.get(date) ?? []), visit]);
  }
  const days: CommuteDay[] = [];
  for (const [date, list] of byDate) {
    if (!isWeekday(date)) continue;
    const arrival = list.find((v) => v.placeId === targetPlaceId && v.kind !== 'geofence_exit'
      && seoulMinutes(v.at) < commuteRule.arrivalLatestMin);
    if (!arrival) continue;
    const exit = list.filter((v) => v.kind === 'geofence_exit' && v.placeId !== targetPlaceId
      && v.at.getTime() < arrival.at.getTime()).pop();
    let day: CommuteDay = { date, arrivalEvidenceId: arrival.evidenceId };
    if (exit) {
      day = { ...day, departureEvidenceId: exit.evidenceId, departurePlaceId: exit.placeId, departureMin: seoulMinutes(exit.at),
        method: 'home_exit' };
    } else if (arrival.tripDurationS) {
      day = { ...day, departureMin: seoulMinutes(new Date(arrival.at.getTime() - arrival.tripDurationS * 1000)),
        method: 'arrival_minus_trip' };
    }
    // A known departure outside the morning window is not a commute (e.g. a midday trip).
    if (day.departureMin !== undefined
      && (day.departureMin < commuteRule.departureStartMin || day.departureMin >= commuteRule.departureEndMin)) continue;
    days.push(day);
  }
  return days;
}

/**
 * Weekdays the user commutes on. Each weekday is kept unless it came round often enough (holidays and the days before
 * the first commute in the window not counted) and the user went on at most a quarter of those days. Never empty.
 */
export function learnWeekdays(days: CommuteDay[], windowStart: Date, windowEnd: Date,
  holidays: ReadonlySet<string> = KOREAN_PUBLIC_HOLIDAYS): number[] {
  const possible = new Map<number, number>();
  const last = seoulDate(new Date(windowEnd.getTime() - 1));
  // Before the first commute there may be no record at all, which says nothing about the weekdays.
  const first = [...days].map((d) => d.date).sort()[0];
  if (!first) return [...ALL_WEEKDAYS];
  const start = first > seoulDate(windowStart) ? first : seoulDate(windowStart);
  for (let date = start; date <= last; date = new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)) {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6 || holidays.has(date)) continue;
    possible.set(weekday, (possible.get(weekday) ?? 0) + 1);
  }
  const present = new Map<number, number>();
  for (const day of days) {
    const weekday = new Date(`${day.date}T00:00:00Z`).getUTCDay();
    present.set(weekday, (present.get(weekday) ?? 0) + 1);
  }
  const kept = ALL_WEEKDAYS.filter((weekday) => {
    const came = possible.get(weekday) ?? 0;
    return came < commuteRule.weekdayMinSamples || (present.get(weekday) ?? 0) / came > commuteRule.weekdayMaxShareToDrop;
  });
  return kept.length ? kept : [...ALL_WEEKDAYS];
}

/** Weekdays from the longer weekday window, for the place the decision is about. */
function weekdaysOf(input: CommuteInput, placeId: string | undefined, windowEnd: Date): number[] {
  if (!placeId) return [...ALL_WEEKDAYS];
  const start = new Date(windowEnd.getTime() - commuteRule.weekdayWindowDays * DAY_MS);
  const days = collectCommuteDays(input.visits.filter((v) => v.at >= start && v.at < windowEnd), placeId);
  return learnWeekdays(days, start, windowEnd, input.holidays);
}

export const weekdayText = (weekdays: number[]) => weekdays.map((d) => '일월화수목금토'[d]).join('·');

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

export function scoreDays(days: CommuteDay[]) {
  const timed = days.filter((d) => d.departureMin !== undefined).map((d) => d.departureMin as number);
  const center = timed.length ? median(timed) : undefined;
  const matched = center === undefined ? 0 : timed.filter((m) => Math.abs(m - center) <= commuteRule.toleranceMin).length;
  const required = Math.ceil(days.length * commuteRule.matchRatio);
  return { center, timed: timed.length, matched, required, met: days.length > 0 && matched >= required };
}

export const confidenceOf = (matched: number) => matched >= commuteRule.frequentDays ? 'frequent'
  : matched >= commuteRule.sometimesDays ? 'sometimes' : undefined;

/** Leaving home as the start of the routine, when most observed days began with leaving it; otherwise undefined. */
export function leavingFor(days: CommuteDay[], homePlaceId: string): Leaving | undefined {
  const left = days.filter((d) => d.method === 'home_exit' && d.departurePlaceId === homePlaceId)
    .map((d) => d.departureMin as number);
  if (!days.length || left.length < Math.ceil(days.length * commuteRule.matchRatio)) return undefined;
  const step = commuteRule.leavingRoundMin;
  const first = Math.min(...left);
  const last = Math.max(...left);
  const from = Math.max(commuteRule.departureStartMin, Math.floor((first - commuteRule.leavingMarginMin) / step) * step);
  const to = Math.min(commuteRule.departureEndMin, Math.ceil((last + commuteRule.leavingMarginMin) / step) * step);
  return { placeId: homePlaceId, between: [formatMinutes(from), formatMinutes(to)],
    observed: [formatMinutes(first), formatMinutes(last)], days: left.length };
}

export function judgeCommute(input: CommuteInput, options: CommuteOptions = {}): CommuteDecision {
  const windowEnd = input.now;
  const windowStart = new Date(windowEnd.getTime() - commuteRule.windowDays * DAY_MS);
  const visits = input.visits.filter((v) => v.at >= windowStart && v.at < windowEnd);
  const officeId = input.registered.officePlaceId;

  let placeId = officeId;
  let days: CommuteDay[] = [];
  if (officeId) {
    days = collectCommuteDays(visits, officeId);
  } else {
    // Without a registered office, the place with the most morning-arrival weekdays is the candidate.
    const candidates = [...new Set(visits.map((v) => v.placeId))].filter((id) => id !== input.registered.homePlaceId);
    for (const candidate of candidates) {
      const candidateDays = collectCommuteDays(visits, candidate);
      if (candidateDays.length > days.length) { days = candidateDays; placeId = candidate; }
    }
  }

  const score = scoreDays(days);
  const minDays = officeId ? commuteRule.registeredMinDays : commuteRule.unregisteredMinDays;
  let outcome: CommuteDecision['outcome'];
  if (days.length >= minDays && score.met) outcome = 'timed_proposal';
  else if (officeId) outcome = 'confirm_proposal';
  else outcome = 'observing';
  const homeId = input.registered.homePlaceId;
  const leaving = options.leaving && outcome !== 'timed_proposal' && homeId && placeId && placeId !== homeId
    && days.length >= minDays ? leavingFor(days, homeId) : undefined;
  if (leaving) outcome = 'confirm_proposal';

  const usedIds = days.flatMap((d) => [d.arrivalEvidenceId, d.departureEvidenceId].filter(Boolean) as string[]);
  const evidenceIds = [...(officeId && input.registered.evidenceId ? [input.registered.evidenceId] : []), ...usedIds];
  const used = new Set(usedIds);
  return {
    outcome,
    placeId: outcome === 'observing' ? undefined : placeId,
    registered: Boolean(officeId),
    departure: outcome === 'timed_proposal' && score.center !== undefined ? formatMinutes(score.center) : undefined,
    weekdays: weekdaysOf(input, placeId, windowEnd),
    observedDays: days.length,
    timedDays: score.timed,
    matchedDays: score.matched,
    requiredDays: score.required,
    confidence: outcome === 'timed_proposal' ? confidenceOf(score.matched) : undefined,
    ...(leaving ? { leaving } : {}),
    windowStart,
    windowEnd,
    days,
    evidenceIds,
    includesSynthetic: input.visits.some((v) => used.has(v.evidenceId) && v.synthetic)
      || Boolean(officeId && input.registered.synthetic),
  };
}
