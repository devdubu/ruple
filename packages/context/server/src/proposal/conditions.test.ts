import { describe, expect, it } from 'vitest';
import { approvedCondition, type AccumulationCondition } from './conditions';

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
