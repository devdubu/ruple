// Shapes of routine_proposal.estimated_condition by routine kind, and the condition after the user's changes.

/** Why an approved routine is being offered a change, and what it was. */
export interface AdjustmentNote {
  reason: 'drift' | 'repeated_skips' | 'repeated_snoozes';
  baseProposalId: string;
  from: { departure?: string | null; intervalDays?: number | null };
  /** Days, intervals or skips this is based on. */
  observed: number;
}

/** Start the routine when the user leaves this place inside these Seoul times (judge-commute leavingFor). */
export interface LeavingCondition { placeId: string; between: [string, string] }

export interface CommuteCondition {
  kind: 'commute';
  weekdays: number[];
  departure: string | null;
  timeZone: 'Asia/Seoul';
  /** Only on a confirm card without a time: approving it as it is starts the routine on leaving home. */
  leaving?: LeavingCondition;
  adjustment?: AdjustmentNote;
}

export interface AccumulationCondition {
  kind: 'accumulation';
  /** Recorded interval; null on a registered place's ask card until the user picks one. */
  intervalDays: number | null;
  thresholdSource: 'history' | 'user' | null;
  lastVisitId: string;
  lastVisitAt: string;
  nextDueAt: string | null;
  visitCount: number;
  intervalsDays: number[];
  choicesDays: number[] | null;
  timeZone: 'Asia/Seoul';
  adjustment?: AdjustmentNote;
}

export interface MaintenanceCondition {
  kind: 'maintenance';
  item: 'engine_oil';
  visitId: string;
  baselineAt: string;
  baselineOdometerKm: number | null;
  kmSinceBaseline: number | null;
  dailyKm: number | null;
  thresholdKm: number;
  thresholdMonths: number;
  thresholdSource: 'official';
  source: string;
  dueByKmAt: string | null;
  dueByTimeAt: string;
  nextDueAt: string;
  timeZone: 'Asia/Seoul';
}

export type ProposalCondition = CommuteCondition | AccumulationCondition | MaintenanceCondition;

/** What the user may change when approving with changes. */
export interface Modification { departureLocalTime?: string; weekdays?: number[]; intervalDays?: number }

const DAY = 86_400_000;

/**
 * What must differ from a rejected condition before the proposal may come back while it is still resting (2026-11-12).
 * The same bands as the adjustment rules (tuning/adjustment-rules.ts), our own judgment.
 */
export const changedConditionRule = { departureMin: 20, intervalRatio: 0.25 } as const;

export const minutesOf = (time: string | null | undefined) => {
  const match = /^(\d{2}):(\d{2})$/.exec(time ?? '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** The rounded median of the recorded intervals, as the accumulation judgment takes it; null without any. */
function recordedInterval(intervals: number[] | undefined): number | null {
  if (!Array.isArray(intervals) || intervals.length === 0) return null;
  const sorted = [...intervals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * True when what the records now suggest is clearly not what the user turned down: another departure time, another
 * interval, or a newer service. A condition that cannot be compared never counts as changed.
 */
export function conditionChanged(rejected: unknown, next: ProposalCondition): boolean {
  const before = rejected as Partial<ProposalCondition> | null;
  if (!before || before.kind !== next.kind || 'adjustment' in before && before.adjustment) return false;
  if (next.kind === 'commute') {
    const was = minutesOf((before as CommuteCondition).departure);
    const now = minutesOf(next.departure);
    return was !== null && now !== null && Math.abs(now - was) >= changedConditionRule.departureMin;
  }
  if (next.kind === 'accumulation') {
    // An interval the user set is not what the records said then, so compare with the records of that time (the same
    // median the judgment uses): the records merely differing from the user's own value is not news, and without this
    // the card the user just turned down would come back on the next judgment (review 2026-11-12).
    const rejectedCard = before as AccumulationCondition;
    const was = rejectedCard.thresholdSource === 'user' ? recordedInterval(rejectedCard.intervalsDays) : rejectedCard.intervalDays;
    const now = next.intervalDays;
    return typeof was === 'number' && was > 0 && now !== null && Math.abs(now - was) > was * changedConditionRule.intervalRatio;
  }
  return (before as MaintenanceCondition).visitId !== next.visitId;
}

/** Track B never fires a date already past, so an overdue date moves to 09:00 Seoul time the next day (track B answer B1). */
export function deliverableDueAt(dueAt: Date, now: Date): Date {
  if (dueAt.getTime() > now.getTime()) return dueAt;
  const seoulToday = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  return new Date(Date.parse(`${seoulToday}T09:00:00+09:00`) + DAY);
}

/** Condition as approved: the proposal's condition with the user's changes applied. */
export function approvedCondition(condition: ProposalCondition, change: Modification | null): ProposalCondition {
  if (condition.kind === 'commute') {
    const approved: CommuteCondition = { ...condition, departure: change?.departureLocalTime ?? condition.departure,
      weekdays: change?.weekdays ?? condition.weekdays };
    // A time the user gave replaces leaving home: the routine then runs at that time.
    if (approved.departure !== null) delete approved.leaving;
    return approved;
  }
  // An ask card prefilled with the recorded interval and approved as is follows the user's record (review #5).
  if (condition.kind === 'accumulation' && change?.intervalDays === undefined && condition.intervalDays !== null
    && condition.thresholdSource === null) {
    return { ...condition, thresholdSource: 'history',
      nextDueAt: new Date(new Date(condition.lastVisitAt).getTime() + condition.intervalDays * DAY).toISOString() };
  }
  if (condition.kind === 'accumulation' && change?.intervalDays !== undefined) {
    const nextDueAt = new Date(new Date(condition.lastVisitAt).getTime() + change.intervalDays * DAY).toISOString();
    return { ...condition, intervalDays: change.intervalDays, thresholdSource: 'user', nextDueAt };
  }
  return condition;
}
