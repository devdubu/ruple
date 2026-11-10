import { describe, expect, it } from 'vitest';
import { convergenceReport, simulate } from '../quality/convergence';
import { commuteDrift, intervalDrift, stretchedInterval } from './adjustment-rules';

const eight = 8 * 60;

describe('commute drift', () => {
  it('suggests the time the latest departures agree on', () => {
    expect(commuteDrift([440, 445, 438, 442, 447, 441, 443], eight + 5)).toEqual({ departureMin: 440, observedDays: 7 });
  });
  it('waits for enough departures', () => {
    expect(commuteDrift([440, 445, 438, 442, 447, 441], eight + 5)).toBeNull();
  });
  it('leaves a small difference alone', () => {
    expect(commuteDrift([eight + 15, eight + 18, eight + 12, eight + 20, eight + 16, eight + 14, eight + 17], eight + 5)).toBeNull();
  });
  it('says nothing when the departures agree on nothing', () => {
    expect(commuteDrift([420, 560, 430, 570, 500, 410, 580], eight)).toBeNull();
  });
  it('looks only at the latest departures', () => {
    expect(commuteDrift([eight, eight, eight, eight, eight, 440, 440, 440, 440, 440, 440, 440, 440, 440, 440], eight + 5)?.departureMin).toBe(440);
  });
});

describe('interval drift', () => {
  it('suggests the shorter interval when visits come clearly sooner', () => {
    expect(intervalDrift([21, 22, 20], 35)).toEqual({ intervalDays: 21, observed: 3 });
  });
  it('suggests the longer interval when visits come clearly later', () => {
    expect(intervalDrift([60, 58], 35)?.intervalDays).toBe(59);
  });
  it('needs at least two intervals, all on the same side', () => {
    expect(intervalDrift([60], 35)).toBeNull();
    expect(intervalDrift([60, 20], 35)).toBeNull();
    expect(intervalDrift([36, 33], 35)).toBeNull();
  });
  it('does not suggest outside the allowed range', () => {
    expect(intervalDrift([8, 9], 30)).toBeNull();
  });
});

describe('longer interval after skips', () => {
  it('offers half as long again, up to the limit', () => {
    expect(stretchedInterval(28)).toBe(42);
    expect(stretchedInterval(300)).toBe(365);
    expect(stretchedInterval(365)).toBeNull();
  });
});

describe('following a habit (simulated)', () => {
  const byHabit = (users: number, first?: number) => Object.fromEntries(convergenceReport(users, first).map((r) => [r.habit, r]));

  it.each([[1], [401]])('follows a change and leaves a steady habit alone (users from %i)', (first) => {
    const report = byHabit(200, first);
    expect(report.steady.questionsPerUser).toBeLessThan(0.02);
    expect(report.shifted.followed).toBe(200);
    expect(report.shifted.medianDaysToFollow).toBeLessThanOrEqual(10);
    expect(report.shifted.medianFinalErrorMin).toBeLessThanOrEqual(10);
    expect(report.shifted.questionsPerUser).toBeLessThan(1.5);
    expect(report.loose_shift.followed).toBeGreaterThanOrEqual(195);
    expect(report.erratic.questionsPerUser).toBeLessThan(0.05);
  });

  it('is the same for the same user', () => {
    expect(simulate('shifted', 3)).toEqual(simulate('shifted', 3));
  });
});
