import { describe, expect, it } from 'vitest';
import { byPriority, capProposals, DAILY_PROPOSAL_LIMIT, seoulDayStart } from './frequency-cap';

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

describe('which card goes first', () => {
  const card = (routineKind: string, day: number) => ({ routineKind, createdAt: new Date(Date.UTC(2026, 10, day)) });

  it('puts maintenance before long-cycle visits before commute, whatever their age', () => {
    const sorted = [card('commute', 9), card('accumulation', 1), card('maintenance', 2)].sort(byPriority);
    expect(sorted.map((c) => c.routineKind)).toEqual(['maintenance', 'accumulation', 'commute']);
  });

  it('puts the newest first within a kind', () => {
    expect([card('commute', 1), card('commute', 5)].sort(byPriority).map((c) => c.createdAt.getUTCDate())).toEqual([5, 1]);
  });
});
