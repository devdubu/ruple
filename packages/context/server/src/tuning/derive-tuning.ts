// Turns the user's reactions into what later judgments must respect (design v0.1 D2, D3). Pure function.
// The values are our own judgment and are to be adjusted after measuring on the synthetic history.
// A first rejection, "not this time" and a deletion rest the proposal for a time that follows the routine's own rhythm
// (2026-11-12): a fixed 90 days cost a commuter about 64 working days and a five-weekly car wash about two visits.
// Rejection measured in quality/rejection.ts; the "not this time" and deletion values are not measured yet.

export const TUNING_METHOD_VERSION = 'tuning-v2';
const DAY = 86_400_000;

export const tuningRule = {
  /** Commute: two weeks, about ten working days. */
  commuteRejectHoldDays: 14,
  /** Long-cycle visit: two of the user's own intervals, kept within these bounds. */
  intervalRejectHoldFactor: 2,
  intervalRejectHoldMinDays: 30,
  intervalRejectHoldMaxDays: 180,
  /** Maintenance: until the time limit of the rejected reminder, and at least this long. A newer service ends it earlier. */
  maintenanceRejectHoldMinDays: 30,
  /** An adjustment card, an ask card with no interval yet, or a condition that cannot be read. */
  rejectHoldFallbackDays: 90,
  rejectsToBlock: 2,
  postponesToSuppress: 2,
  /** "Not this time": a commute comes back after a week, a visit after one interval (14–30 days), the rest after 30. */
  commutePostponeDays: 7,
  intervalPostponeMinDays: 14,
  intervalPostponeMaxDays: 30,
  postponeFallbackDays: 30,
  /** Twice in a row: three times as long. */
  repeatedPostponeFactor: 3,
  /** A deleted routine: a commute after 60 days, a visit after four intervals (60–365 days), the rest after 180. */
  commuteDeleteDays: 60,
  intervalDeleteFactor: 4,
  intervalDeleteMinDays: 60,
  intervalDeleteMaxDays: 365,
  deleteFallbackDays: 180,
  skipsToAdjust: 3,
  snoozesToAdjust: 3,
} as const;

export type ReactionKind =
  | 'approved' | 'approved_modified' | 'rejected' | 'postponed'
  | 'routine_deleted' | 'routine_disabled' | 'routine_enabled'
  | 'execution_skipped' | 'alert_snoozed'
  | 'execution_succeeded' | 'execution_failed' | 'execution_unconfirmed' | 'execution_expired'
  | 'proposal_released'
  /** The user has answered an adjustment of this routine, so the streak that raised it is over. */
  | 'adjustment_answered';

export interface Reaction {
  proposalId: string;
  at: Date;
  kind: ReactionKind;
  modification?: unknown;
  /** The condition of the proposal version that was answered; sets how long a rejection rests. */
  condition?: unknown;
}

export type TuningReason = 'rejected' | 'rejected_twice' | 'postponed_twice' | 'routine_deleted' | 'routine_disabled';
export type TuningAdjustment = 'repeated_skips' | 'repeated_snoozes';

export interface Tuning {
  proposalId: string;
  suppressedUntil: Date | null;
  blocked: boolean;
  reason: TuningReason | null;
  rejectCount: number;
  postponeStreak: number;
  skipStreak: number;
  snoozeCount: number;
  /** The value the user set when approving with a change; it always wins over a learned value. */
  userValue: unknown;
  adjustment: TuningAdjustment | null;
  lastReactionAt: Date;
}

const addDays = (at: Date, days: number) => new Date(at.getTime() + days * DAY);

/** When a first rejection of a proposal with this condition stops resting. */
export function rejectHoldUntil(condition: unknown, at: Date): Date {
  const c = (condition ?? {}) as { kind?: string; adjustment?: unknown; intervalDays?: number | null; dueByTimeAt?: string };
  const rule = tuningRule;
  if (c.adjustment) return addDays(at, rule.rejectHoldFallbackDays);
  if (c.kind === 'commute') return addDays(at, rule.commuteRejectHoldDays);
  if (c.kind === 'accumulation' && typeof c.intervalDays === 'number' && c.intervalDays > 0) {
    const days = Math.min(Math.max(c.intervalDays * rule.intervalRejectHoldFactor, rule.intervalRejectHoldMinDays),
      rule.intervalRejectHoldMaxDays);
    return addDays(at, days);
  }
  if (c.kind === 'maintenance' && c.dueByTimeAt) {
    const due = new Date(c.dueByTimeAt);
    const least = addDays(at, rule.maintenanceRejectHoldMinDays);
    return Number.isNaN(due.getTime()) || due < least ? least : due;
  }
  return addDays(at, rule.rejectHoldFallbackDays);
}

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);
const intervalOf = (condition: unknown) => {
  const c = (condition ?? {}) as { kind?: string; adjustment?: unknown; intervalDays?: number | null };
  return c.kind === 'accumulation' && !c.adjustment && typeof c.intervalDays === 'number' && c.intervalDays > 0 ? c.intervalDays : null;
};
const isPlainCommute = (condition: unknown) => {
  const c = (condition ?? {}) as { kind?: string; adjustment?: unknown };
  return c.kind === 'commute' && !c.adjustment;
};

/** Days a "not this time" hides the proposal; `repeated` for the second in a row. */
export function postponeDays(condition: unknown, repeated: boolean): number {
  const rule = tuningRule;
  const interval = intervalOf(condition);
  const once = isPlainCommute(condition) ? rule.commutePostponeDays
    : interval !== null ? clamp(interval, rule.intervalPostponeMinDays, rule.intervalPostponeMaxDays) : rule.postponeFallbackDays;
  return repeated ? once * rule.repeatedPostponeFactor : once;
}

/** When a deleted routine may be offered again. */
export function deleteHoldUntil(condition: unknown, at: Date): Date {
  const rule = tuningRule;
  const interval = intervalOf(condition);
  const days = isPlainCommute(condition) ? rule.commuteDeleteDays
    : interval !== null ? clamp(interval * rule.intervalDeleteFactor, rule.intervalDeleteMinDays, rule.intervalDeleteMaxDays)
      : rule.deleteFallbackDays;
  return addDays(at, days);
}

function apply(tuning: Tuning, reaction: Reaction) {
  tuning.lastReactionAt = reaction.at;
  const hold = (reason: TuningReason, until: Date | null, blocked = false) => {
    tuning.reason = reason; tuning.suppressedUntil = until; tuning.blocked = blocked;
  };
  const release = () => { tuning.reason = null; tuning.suppressedUntil = null; tuning.blocked = false; };

  switch (reaction.kind) {
    case 'approved':
    case 'approved_modified':
      release();
      tuning.rejectCount = 0; tuning.postponeStreak = 0; tuning.skipStreak = 0; tuning.snoozeCount = 0;
      if (reaction.kind === 'approved_modified') tuning.userValue = reaction.modification ?? null;
      break;
    case 'rejected':
      tuning.rejectCount += 1; tuning.postponeStreak = 0;
      if (tuning.rejectCount >= tuningRule.rejectsToBlock) hold('rejected_twice', null, true);
      else hold('rejected', rejectHoldUntil(reaction.condition, reaction.at));
      break;
    case 'postponed':
      tuning.postponeStreak += 1;
      if (tuning.postponeStreak >= tuningRule.postponesToSuppress) {
        hold('postponed_twice', addDays(reaction.at, postponeDays(reaction.condition, true)));
      }
      break;
    case 'proposal_released':
      release();
      tuning.rejectCount = 0; tuning.postponeStreak = 0;
      break;
    case 'adjustment_answered':
      tuning.skipStreak = 0; tuning.snoozeCount = 0;
      break;
    case 'routine_deleted':
      hold('routine_deleted', deleteHoldUntil(reaction.condition, reaction.at));
      break;
    case 'routine_disabled':
      hold('routine_disabled', null, true);
      break;
    case 'routine_enabled':
      if (tuning.reason === 'routine_disabled') release();
      break;
    case 'execution_skipped':
      tuning.skipStreak += 1;
      break;
    case 'alert_snoozed':
      tuning.snoozeCount += 1;
      break;
    case 'execution_succeeded':
      tuning.skipStreak = 0;
      break;
    case 'execution_failed':
    case 'execution_unconfirmed':
    case 'execution_expired':
      // A failed delivery says nothing about what the user wants.
      break;
  }
}

function adjustmentOf(tuning: Tuning): TuningAdjustment | null {
  if (tuning.skipStreak >= tuningRule.skipsToAdjust) return 'repeated_skips';
  if (tuning.snoozeCount >= tuningRule.snoozesToAdjust) return 'repeated_snoozes';
  return null;
}

/** One result per proposal that has at least one reaction. */
export function deriveTuning(reactions: Reaction[]): Tuning[] {
  const byProposal = new Map<string, Tuning>();
  for (const reaction of [...reactions].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    let tuning = byProposal.get(reaction.proposalId);
    if (!tuning) {
      tuning = { proposalId: reaction.proposalId, suppressedUntil: null, blocked: false, reason: null, rejectCount: 0,
        postponeStreak: 0, skipStreak: 0, snoozeCount: 0, userValue: null, adjustment: null, lastReactionAt: reaction.at };
      byProposal.set(reaction.proposalId, tuning);
    }
    apply(tuning, reaction);
  }
  return [...byProposal.values()].map((tuning) => ({ ...tuning, adjustment: adjustmentOf(tuning) }));
}

export const isSuppressed = (tuning: Pick<Tuning, 'blocked' | 'suppressedUntil'>, now: Date) =>
  tuning.blocked || (tuning.suppressedUntil !== null && tuning.suppressedUntil > now);
