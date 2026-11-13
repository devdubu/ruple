// What a commute judgment means after the user turned down an earlier proposal (2026-11-12). Pure function.
// The 28-day window keeps the turned-down time for weeks, and a window that mixes the old and the new time can land
// between them: simulated, that middle time was turned down again and blocked the proposal for 60 of 200 loose users
// (quality/rejection.ts). So after a rejection only the days since then are judged:
// - early: the departures since then clearly moved away from the rejected time (the adjustment rule, commuteDrift).
//   This may come back before the rest ends.
// - afterRest: the same days scored with the commute rule itself (±20 min on 70 %). Used once the rest is over.
import { adjustmentRule, commuteDrift } from '../tuning/adjustment-rules';
import { minutesOf } from '../proposal/conditions';
import { commuteRule, confidenceOf, formatMinutes, leavingFor, scoreDays, seoulDate, type CommuteDecision } from './judge-commute';

export interface AfterRejection { early: CommuteDecision | null; afterRest: CommuteDecision }

export function afterRejection(decision: CommuteDecision, rejectedAt: Date, rejectedDeparture: string | null): AfterRejection {
  const after = decision.days.filter((d) => d.date > seoulDate(rejectedAt));
  const timed = after.filter((d) => d.departureMin !== undefined);
  const rejectedMin = minutesOf(rejectedDeparture);

  let early: CommuteDecision | null = null;
  const drift = rejectedMin === null ? null : commuteDrift(timed.map((d) => d.departureMin as number), rejectedMin);
  if (drift) {
    // The same days commuteDrift looked at, counted against the time it found.
    const recent = timed.slice(-adjustmentRule.recentDepartures);
    const matchedDays = recent.filter((d) => Math.abs((d.departureMin as number) - drift.departureMin) <= adjustmentRule.bandMin).length;
    early = {
      ...decision, outcome: 'timed_proposal', departure: formatMinutes(drift.departureMin), days: recent,
      observedDays: recent.length, timedDays: recent.length, matchedDays, requiredDays: Math.ceil(recent.length * adjustmentRule.bandRatio),
      confidence: confidenceOf(matchedDays), sinceRejection: { days: recent.length, matchedDays, toleranceMin: adjustmentRule.bandMin },
    };
  }
  if (early) return { early, afterRest: early };
  if (!after.length) return { early: null, afterRest: decision };

  const score = scoreDays(after);
  const minDays = decision.registered ? commuteRule.registeredMinDays : commuteRule.unregisteredMinDays;
  const met = after.length >= minDays && score.met && score.center !== undefined;
  // "When you leave home" is read again from the same days, like the time.
  const rest: CommuteDecision = { ...decision };
  delete rest.leaving;
  const leaving = !met && decision.leaving && after.length >= minDays ? leavingFor(after, decision.leaving.placeId) : undefined;
  const afterRest: CommuteDecision = {
    ...rest,
    ...(leaving ? { leaving } : {}),
    outcome: met ? 'timed_proposal' : decision.registered || leaving ? 'confirm_proposal' : 'observing',
    departure: met ? formatMinutes(score.center as number) : undefined,
    days: after, observedDays: after.length, timedDays: score.timed, matchedDays: score.matched, requiredDays: score.required,
    confidence: met ? confidenceOf(score.matched) : undefined,
    sinceRejection: { days: after.length, matchedDays: score.matched, toleranceMin: commuteRule.toleranceMin },
  };
  if (afterRest.outcome === 'observing') afterRest.placeId = undefined;
  return { early: null, afterRest };
}
