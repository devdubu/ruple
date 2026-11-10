// Turns the user's reactions into what later judgments must respect (design v0.1 D2, D3). Pure function.
// The values are our own judgment and are to be adjusted after measuring on the synthetic history.

export const TUNING_METHOD_VERSION = 'tuning-v1';
const DAY = 86_400_000;

export const tuningRule = {
  rejectSuppressDays: 90,
  rejectsToBlock: 2,
  postponesToSuppress: 2,
  postponeSuppressDays: 90,
  deleteSuppressDays: 180,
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
      else hold('rejected', addDays(reaction.at, tuningRule.rejectSuppressDays));
      break;
    case 'postponed':
      tuning.postponeStreak += 1;
      if (tuning.postponeStreak >= tuningRule.postponesToSuppress) {
        hold('postponed_twice', addDays(reaction.at, tuningRule.postponeSuppressDays));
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
      hold('routine_deleted', addDays(reaction.at, tuningRule.deleteSuppressDays));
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
