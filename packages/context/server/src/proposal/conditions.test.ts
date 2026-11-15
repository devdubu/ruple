import { describe, expect, it } from 'vitest';
import { approvedCondition, conditionChanged, type AccumulationCondition, type CommuteCondition, type MaintenanceCondition } from './conditions';

const ask: AccumulationCondition = {
  kind: 'accumulation', intervalDays: 35, thresholdSource: null, lastVisitId: 'v', lastVisitAt: '2026-06-27T04:50:00.000Z',
  nextDueAt: null, visitCount: 3, intervalsDays: [36, 34], choicesDays: [14, 30, 90], timeZone: 'Asia/Seoul',
};

describe('approved condition', () => {
  it('an ask card with a recorded interval, approved as is, uses the record as its source (review #5)', () => {
    const c = approvedCondition(ask, null) as AccumulationCondition;
    expect(c).toMatchObject({ intervalDays: 35, thresholdSource: 'history', nextDueAt: '2026-08-01T04:50:00.000Z' });
  });

  it('an interval the user picked is the user source', () => {
    const c = approvedCondition(ask, { intervalDays: 30 }) as AccumulationCondition;
    expect(c).toMatchObject({ intervalDays: 30, thresholdSource: 'user', nextDueAt: '2026-07-27T04:50:00.000Z' });
  });
});

describe('changed since a rejection', () => {
  const commute = (departure: string | null): CommuteCondition => ({ kind: 'commute', weekdays: [1, 2, 3, 4, 5], departure, timeZone: 'Asia/Seoul' });
  const every = (intervalDays: number | null): AccumulationCondition => ({ ...ask, intervalDays });
  const service = (visitId: string) => ({ kind: 'maintenance', visitId }) as MaintenanceCondition;

  it('counts a departure 20 minutes or more away as changed', () => {
    expect(conditionChanged(commute('08:05'), commute('08:20'))).toBe(false);
    expect(conditionChanged(commute('08:05'), commute('08:25'))).toBe(true);
    expect(conditionChanged(commute('08:05'), commute('07:40'))).toBe(true);
  });

  it('counts an interval more than a quarter away as changed', () => {
    expect(conditionChanged(every(35), every(43))).toBe(false);
    expect(conditionChanged(every(35), every(44))).toBe(true);
    expect(conditionChanged(every(35), every(26))).toBe(true);
  });

  it('counts a newer service as changed', () => {
    expect(conditionChanged(service('v1'), service('v1'))).toBe(false);
    expect(conditionChanged(service('v1'), service('v2'))).toBe(true);
  });

  it('never counts what it cannot compare', () => {
    expect(conditionChanged(commute(null), commute('09:00'))).toBe(false);
    expect(conditionChanged(every(null), every(60))).toBe(false);
    expect(conditionChanged(null, commute('09:00'))).toBe(false);
    expect(conditionChanged(every(35), commute('09:00'))).toBe(false);
    expect(conditionChanged({ ...commute('08:05'), adjustment: { reason: 'drift' } }, commute('09:00'))).toBe(false);
  });

  it('compares an interval the user set with the records of that time, not with the user value (review 2026-11-12)', () => {
    const userSet = { ...every(60), thresholdSource: 'user' as const, intervalsDays: [34, 35, 36] };
    // The records still say 35: only the user's 60 differs, so the rejected card keeps resting.
    expect(conditionChanged(userSet, every(35))).toBe(false);
    // The records themselves moved from 35 to 15: that is news, so it may come back early.
    expect(conditionChanged(userSet, every(15))).toBe(true);
    // Without the records of that time it cannot compare.
    expect(conditionChanged({ ...userSet, intervalsDays: [] }, every(15))).toBe(false);
    expect(conditionChanged({ ...every(60), thresholdSource: 'history' }, every(35))).toBe(true);
  });
});
