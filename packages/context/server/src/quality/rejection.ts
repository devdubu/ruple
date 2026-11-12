// Simulates what happens after a user turns down a commute proposal, under the old rule (rest 90 days) and the current
// one (rest 14 days and judge only the days since, or come back sooner with the time the user now leaves). Uses the
// real commute judgment (judgeCommute, afterRejection) and the real comparison rule (conditionChanged). Pure, seeded and synthetic: it tests the logic of the rules, not their
// effect on real users.
import { afterRejection } from '../commute/after-rejection';
import { judgeCommute, type CommuteDecision, type VisitInput } from '../commute/judge-commute';
import { conditionChanged, minutesOf, type CommuteCondition } from '../proposal/conditions';
import { tuningRule } from '../tuning/derive-tuning';

export type RejectionCase = 'not_needed' | 'wrong_time' | 'wrong_time_loose' | 'not_needed_shifted';
export const rejectionCases: RejectionCase[] = ['not_needed', 'wrong_time', 'wrong_time_loose', 'not_needed_shifted'];
export type RejectionPolicy = 'hold_90' | 'current';

const DAY = 86_400_000;
const HISTORY_DAYS = 28;
const SIM_DAYS = 120;
const START = Date.parse('2026-09-07T00:00:00+09:00');
const BEFORE = 8 * 60 + 5;
const AFTER = 7 * 60 + 20;
/** Close enough that the routine serves the user (as in convergence.ts). */
const CLOSE_MIN = 15;
const HOME = 'home';
const OFFICE = 'office';

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const shifted = (c: RejectionCase) => c !== 'not_needed';
const wants = (c: RejectionCase) => c === 'wrong_time' || c === 'wrong_time_loose';
/** The user's real departure on day `day` (negative days are the history before the first card). */
const truthOf = (c: RejectionCase, day: number) => (shifted(c) && day >= 0 ? AFTER : BEFORE);
const midnight = (day: number) => new Date(START + (HISTORY_DAYS + day) * DAY);
const isWeekday = (day: number) => ![0, 6].includes(new Date(midnight(day).getTime() + 9 * 3_600_000).getUTCDay());

interface Card { departure: string | null }
export interface RejectionRun { questions: number; turnedDown: number; served: boolean; daysToServe: number | null; blocked: boolean }

export function simulateRejection(c: RejectionCase, policy: RejectionPolicy, seed: number): RejectionRun {
  const next = random(seed * 104_729 + c.length);
  const sigma = c === 'wrong_time_loose' ? 14 : 6;
  const visits: VisitInput[] = [];
  const departures = new Map<number, number>();
  const leave = (day: number) => {
    const gaussian = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
    const min = Math.round(truthOf(c, day) + gaussian * sigma);
    departures.set(day, min);
    const at = midnight(day).getTime() + min * 60_000;
    visits.push({ evidenceId: `${day}:exit`, placeId: HOME, kind: 'geofence_exit', at: new Date(at), synthetic: true });
    visits.push({ evidenceId: `${day}:enter`, placeId: OFFICE, kind: 'geofence_enter', at: new Date(at + 35 * 60_000), synthetic: true });
  };
  for (let day = -HISTORY_DAYS; day < 0; day += 1) if (isWeekday(day)) leave(day);

  const run: RejectionRun = { questions: 0, turnedDown: 0, served: false, daysToServe: null, blocked: false };
  let rejected: { day: number; card: Card } | null = null;
  let rejections = 0;
  for (let day = 0; day < SIM_DAYS && !run.served && !run.blocked; day += 1) {
    if (!isWeekday(day)) continue;
    const decision = judgeCommute({ now: midnight(day), registered: { homePlaceId: HOME, officePlaceId: OFFICE }, visits });
    const judged: Card = { departure: decision.outcome === 'timed_proposal' ? decision.departure ?? null : null };
    let card: Card | null = null;
    if (!rejected) card = judged;
    else if (policy === 'hold_90') card = day - rejected.day >= 90 ? judged : null;
    else {
      const paths = afterRejection(decision, midnight(rejected.day), rejected.card.departure);
      const asCard = (d: CommuteDecision): Card | null => (d.outcome === 'observing' ? null
        : { departure: d.outcome === 'timed_proposal' ? d.departure ?? null : null });
      const asCondition = (x: Card): CommuteCondition => ({ kind: 'commute', weekdays: [1, 2, 3, 4, 5], departure: x.departure, timeZone: 'Asia/Seoul' });
      const early = paths.early ? asCard(paths.early) : null;
      if (early && conditionChanged(asCondition(rejected.card), asCondition(early))) card = early;
      else if (day - rejected.day >= tuningRule.commuteRejectHoldDays) card = asCard(paths.afterRest);
    }
    if (card) {
      run.questions += 1;
      // A card with no time asks the user for it, so a user who wants the routine fills in their own time.
      const fits = card.departure === null || Math.abs((minutesOf(card.departure) as number) - truthOf(c, day)) <= CLOSE_MIN;
      if (wants(c) && fits) { run.served = true; run.daysToServe = day; }
      else {
        run.turnedDown += 1;
        rejections += 1;
        if (rejections >= tuningRule.rejectsToBlock) run.blocked = true;
        rejected = { day, card };
      }
    }
    leave(day);
  }
  return run;
}

export interface RejectionReport {
  case: RejectionCase; policy: RejectionPolicy; users: number;
  questionsPerUser: number; turnedDown: number; served: number; medianDaysToServe: number | null; blocked: number;
}

const medianOf = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export function rejectionReport(users: number, firstSeed = 1): RejectionReport[] {
  return rejectionCases.flatMap((c) => (['hold_90', 'current'] as RejectionPolicy[]).map((policy) => {
    const runs = Array.from({ length: users }, (_, i) => simulateRejection(c, policy, firstSeed + i));
    return {
      case: c, policy, users,
      questionsPerUser: runs.reduce((sum, r) => sum + r.questions, 0) / users,
      turnedDown: runs.reduce((sum, r) => sum + r.turnedDown, 0),
      served: runs.filter((r) => r.served).length,
      medianDaysToServe: medianOf(runs.flatMap((r) => (r.daysToServe === null ? [] : [r.daysToServe]))),
      blocked: runs.filter((r) => r.blocked).length,
    };
  }));
}
