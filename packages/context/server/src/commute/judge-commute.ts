// Commute proposal judgment (pure function, no DB).
// Rules: Vault design v0.4 D5 (decided 2026-10-31) with departure source C2 (2026-11-04).
//   - Window: the 28 days before `now`. Weekdays only (Seoul). No holiday handling.
//   - Departure: 1) last exit from another place before the office arrival that day,
//                2) arrival minus trip duration when the arrival carries one.
//   - Commute day: weekday with a morning office arrival whose departure is 05:00–11:00 (Seoul).
//     An arrival before 12:00 without a known departure still counts as an observed day.
//   - Time criterion: departures within ±30 min of the median on ≥ 70 % (rounded up) of observed days.
//   - Registered office: 0–2 days → confirm proposal; ≥ 3 days and criterion → timed proposal;
//     ≥ 3 days without criterion → confirm proposal.
//   - No registered office: ≥ 5 distinct weekdays to the same place and criterion → timed proposal.
//   - Confidence: matched days ≥ 8 "frequent", 5–7 "sometimes", otherwise none.

export const COMMUTE_METHOD_VERSION = 'commute-d5-c2-v1';

const SEOUL_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
export const commuteRule = {
  windowDays: 28,
  departureStartMin: 5 * 60,
  departureEndMin: 11 * 60,
  arrivalLatestMin: 12 * 60,
  toleranceMin: 30,
  matchRatio: 0.7,
  registeredMinDays: 3,
  unregisteredMinDays: 5,
  frequentDays: 8,
  sometimesDays: 5,
} as const;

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
}

export type DepartureMethod = 'home_exit' | 'arrival_minus_trip';

export interface CommuteDay {
  date: string;
  arrivalEvidenceId: string;
  departureEvidenceId?: string;
  departureMin?: number;
  method?: DepartureMethod;
}

export interface CommuteDecision {
  outcome: 'timed_proposal' | 'confirm_proposal' | 'observing';
  placeId?: string;
  registered: boolean;
  departure?: string;
  observedDays: number;
  timedDays: number;
  matchedDays: number;
  requiredDays: number;
  confidence?: 'frequent' | 'sometimes';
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
      day = { ...day, departureEvidenceId: exit.evidenceId, departureMin: seoulMinutes(exit.at), method: 'home_exit' };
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

export function judgeCommute(input: CommuteInput): CommuteDecision {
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

  const usedIds = days.flatMap((d) => [d.arrivalEvidenceId, d.departureEvidenceId].filter(Boolean) as string[]);
  const evidenceIds = [...(officeId && input.registered.evidenceId ? [input.registered.evidenceId] : []), ...usedIds];
  const used = new Set(usedIds);
  return {
    outcome,
    placeId: outcome === 'observing' ? undefined : placeId,
    registered: Boolean(officeId),
    departure: outcome === 'timed_proposal' && score.center !== undefined ? formatMinutes(score.center) : undefined,
    observedDays: days.length,
    timedDays: score.timed,
    matchedDays: score.matched,
    requiredDays: score.required,
    confidence: outcome === 'timed_proposal' ? confidenceOf(score.matched) : undefined,
    windowStart,
    windowEnd,
    days,
    evidenceIds,
    includesSynthetic: input.visits.some((v) => used.has(v.evidenceId) && v.synthetic)
      || Boolean(officeId && input.registered.synthetic),
  };
}
