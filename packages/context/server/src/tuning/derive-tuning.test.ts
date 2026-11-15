import { describe, expect, it } from 'vitest';
import { deriveTuning, isSuppressed, postponeDays, tuningRule, type Reaction, type ReactionKind } from './derive-tuning';

const P = 'proposal-1';
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const r = (n: number, kind: ReactionKind, modification?: unknown): Reaction => ({ proposalId: P, at: day(n), kind, modification });
const one = (...reactions: Reaction[]) => deriveTuning(reactions)[0];

describe('reaction rules', () => {
  const rejectedWith = (condition: unknown) => one({ ...r(0, 'rejected'), condition });
  const restsFor = (condition: unknown, days: number) => {
    const t = rejectedWith(condition);
    expect(t).toMatchObject({ reason: 'rejected', blocked: false, rejectCount: 1 });
    expect(isSuppressed(t, day(days - 1))).toBe(true);
    expect(isSuppressed(t, day(days))).toBe(false);
  };

  it('rests a rejected commute for two weeks', () => {
    restsFor({ kind: 'commute', departure: '08:05' }, tuningRule.commuteRejectHoldDays);
  });

  it('rests a rejected long-cycle visit for two of its intervals, within bounds', () => {
    restsFor({ kind: 'accumulation', intervalDays: 35 }, 70);
    restsFor({ kind: 'accumulation', intervalDays: 14 }, tuningRule.intervalRejectHoldMinDays);
    restsFor({ kind: 'accumulation', intervalDays: 120 }, tuningRule.intervalRejectHoldMaxDays);
  });

  it('rests a rejected maintenance reminder until its time limit, and at least a month', () => {
    restsFor({ kind: 'maintenance', dueByTimeAt: day(200).toISOString() }, 200);
    restsFor({ kind: 'maintenance', dueByTimeAt: day(3).toISOString() }, tuningRule.maintenanceRejectHoldMinDays);
  });

  it('keeps 90 days for an adjustment, an ask card without an interval, and an unknown condition', () => {
    restsFor({ kind: 'commute', departure: '08:40', adjustment: { reason: 'drift' } }, tuningRule.rejectHoldFallbackDays);
    restsFor({ kind: 'accumulation', intervalDays: null }, tuningRule.rejectHoldFallbackDays);
    restsFor(undefined, tuningRule.rejectHoldFallbackDays);
  });

  it('blocks a proposal rejected twice until the user lifts it', () => {
    const t = one(r(0, 'rejected'), r(100, 'rejected'));
    expect(t).toMatchObject({ reason: 'rejected_twice', blocked: true, suppressedUntil: null });
    expect(isSuppressed(t, day(5000))).toBe(true);
  });

  it('holds a proposal only from the second "not this time" in a row', () => {
    expect(one(r(0, 'postponed'))).toMatchObject({ reason: null, postponeStreak: 1 });
    expect(one(r(0, 'postponed'), r(31, 'postponed'))).toMatchObject({ reason: 'postponed_twice', postponeStreak: 2 });
  });

  it('starts the "not this time" count over after another answer', () => {
    expect(one(r(0, 'postponed'), r(1, 'rejected'), r(2, 'postponed')).postponeStreak).toBe(1);
  });

  it('keeps what the user changed and clears earlier holds on approval', () => {
    const t = one(r(0, 'rejected'), r(100, 'approved_modified', { intervalDays: 30 }));
    expect(t).toMatchObject({ reason: null, blocked: false, rejectCount: 0, userValue: { intervalDays: 30 } });
  });

  it('rests a deleted routine by its rhythm', () => {
    const deleted = (condition: unknown) => one(r(0, 'approved'), { ...r(10, 'routine_deleted'), condition });
    const restsUntil = (condition: unknown, days: number) => {
      const t = deleted(condition);
      expect(t.reason).toBe('routine_deleted');
      expect(isSuppressed(t, day(10 + days - 1))).toBe(true);
      expect(isSuppressed(t, day(10 + days))).toBe(false);
    };
    restsUntil({ kind: 'commute', departure: '08:05' }, tuningRule.commuteDeleteDays);
    restsUntil({ kind: 'accumulation', intervalDays: 35 }, 140);
    restsUntil({ kind: 'accumulation', intervalDays: 120 }, tuningRule.intervalDeleteMaxDays);
    restsUntil({ kind: 'maintenance' }, tuningRule.deleteFallbackDays);
  });

  it('hides "not this time" by the rhythm, three times as long the second time', () => {
    expect(postponeDays({ kind: 'commute', departure: '08:05' }, false)).toBe(7);
    expect(postponeDays({ kind: 'commute', departure: '08:05' }, true)).toBe(21);
    expect(postponeDays({ kind: 'accumulation', intervalDays: 21 }, false)).toBe(21);
    expect(postponeDays({ kind: 'accumulation', intervalDays: 90 }, false)).toBe(30);
    expect(postponeDays({ kind: 'accumulation', intervalDays: 90 }, true)).toBe(90);
    expect(postponeDays({ kind: 'maintenance' }, false)).toBe(30);
    expect(postponeDays({ kind: 'commute', departure: '08:40', adjustment: { reason: 'drift' } }, false)).toBe(30);
    const t = one({ ...r(0, 'postponed'), condition: { kind: 'commute' } }, { ...r(8, 'postponed'), condition: { kind: 'commute' } });
    expect(t.reason).toBe('postponed_twice');
    expect(isSuppressed(t, day(8 + 20))).toBe(true);
    expect(isSuppressed(t, day(8 + 21))).toBe(false);
  });

  it('lets the user lift a hold and starts the count over', () => {
    const t = one(r(0, 'rejected'), r(100, 'rejected'), r(101, 'proposal_released'));
    expect(t).toMatchObject({ blocked: false, reason: null, rejectCount: 0 });
    expect(one(r(0, 'rejected'), r(100, 'rejected'), r(101, 'proposal_released'), r(102, 'rejected')).reason).toBe('rejected');
  });

  it('blocks a disabled routine until it is enabled again', () => {
    expect(one(r(0, 'routine_disabled')).blocked).toBe(true);
    expect(one(r(0, 'routine_disabled'), r(1, 'routine_enabled'))).toMatchObject({ blocked: false, reason: null });
  });

  it('does not let enabling a routine lift a hold from a rejection', () => {
    expect(one(r(0, 'rejected'), r(1, 'routine_enabled')).reason).toBe('rejected');
  });

  it('asks for an adjustment after three skips in a row, not after one', () => {
    expect(one(r(0, 'execution_skipped')).adjustment).toBeNull();
    expect(one(r(0, 'execution_skipped'), r(1, 'execution_skipped'), r(2, 'execution_skipped')).adjustment).toBe('repeated_skips');
  });

  it('breaks the skip streak when a run succeeds', () => {
    const t = one(r(0, 'execution_skipped'), r(1, 'execution_skipped'), r(2, 'execution_succeeded'), r(3, 'execution_skipped'));
    expect(t).toMatchObject({ skipStreak: 1, adjustment: null });
  });

  it('asks for an adjustment after three snoozes', () => {
    expect(one(r(0, 'alert_snoozed'), r(1, 'alert_snoozed'), r(2, 'alert_snoozed')).adjustment).toBe('repeated_snoozes');
  });

  it('learns nothing from a delivery that failed', () => {
    expect(one(r(0, 'execution_failed'), r(1, 'execution_unconfirmed'), r(2, 'execution_expired')))
      .toMatchObject({ skipStreak: 0, snoozeCount: 0, reason: null, adjustment: null });
  });

  it('applies reactions in time order whatever order they are read in', () => {
    expect(one(r(100, 'rejected'), r(0, 'approved')).reason).toBe('rejected');
  });

  it('keeps proposals apart and gives nothing without a reaction', () => {
    expect(deriveTuning([])).toEqual([]);
    const results = deriveTuning([r(0, 'rejected'), { ...r(0, 'approved'), proposalId: 'proposal-2' }]);
    expect(results.map((t) => t.reason).sort()).toEqual(['rejected', null].sort());
  });
});
