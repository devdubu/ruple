import { describe, expect, it } from 'vitest';
import { capProposals, DAILY_PROPOSAL_LIMIT, seoulDayStart } from './frequency-cap';

describe('daily proposal budget', () => {
  it('shows at most the daily limit', () => {
    expect(capProposals([1, 2, 3, 4], 0)).toHaveLength(DAILY_PROPOSAL_LIMIT);
  });

  it('counts what was already answered today', () => {
    expect(capProposals([1, 2, 3], 1)).toEqual([1]);
    expect(capProposals([1, 2, 3], 2)).toEqual([]);
    expect(capProposals([1, 2, 3], 5)).toEqual([]);
  });

  it('starts the day at midnight in Seoul', () => {
    expect(seoulDayStart(new Date('2026-11-09T14:59:00Z')).toISOString()).toBe('2026-11-08T15:00:00.000Z');
    expect(seoulDayStart(new Date('2026-11-09T15:00:00Z')).toISOString()).toBe('2026-11-09T15:00:00.000Z');
  });
});
