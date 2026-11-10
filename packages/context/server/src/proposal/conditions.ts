// Shapes of routine_proposal.estimated_condition by routine kind, and the condition after the user's changes.

/** Why an approved routine is being offered a change, and what it was. */
export interface AdjustmentNote {
  reason: 'drift' | 'repeated_skips' | 'repeated_snoozes';
  baseProposalId: string;
  from: { departure?: string | null; intervalDays?: number | null };
  /** Days, intervals or skips this is based on. */
  observed: number;
}

export interface CommuteCondition {
  kind: 'commute';
  weekdays: number[];
  departure: string | null;
  timeZone: 'Asia/Seoul';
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

/** Track B never fires a date already past, so an overdue date moves to 09:00 Seoul time the next day (track B answer B1). */
export function deliverableDueAt(dueAt: Date, now: Date): Date {
  if (dueAt.getTime() > now.getTime()) return dueAt;
  const seoulToday = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  return new Date(Date.parse(`${seoulToday}T09:00:00+09:00`) + DAY);
}

/** Condition as approved: the proposal's condition with the user's changes applied. */
export function approvedCondition(condition: ProposalCondition, change: Modification | null): ProposalCondition {
  if (condition.kind === 'commute') {
    return { ...condition, departure: change?.departureLocalTime ?? condition.departure,
      weekdays: change?.weekdays ?? condition.weekdays };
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
