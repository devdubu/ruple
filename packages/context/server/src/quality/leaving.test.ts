import { describe, expect, it } from 'vitest';
import { leavingCase, leavingReport } from './leaving';

describe('when you leave home, on the realistic history', () => {
  // Measured 2026-11-13. Users 1–90: 89 flexible workers get the card and 2115 of their 2170 later departures fall inside
  // the window (97.5 %), median width 200 min. Users 401–490: 2115 of 2166 (97.6 %), 190 min.
  it.each([[1, 0.97], [401, 0.97]])('covers most later departures of flexible workers (users from %i)', (first, share) => {
    const flexible = leavingReport(90, first).find((r) => r.persona === 'flexible')!;
    expect(flexible.leaving).toBe(flexible.confirmOn);
    expect(flexible.leaving).toBeGreaterThanOrEqual(88);
    expect(flexible.inside / flexible.laterDepartures).toBeGreaterThanOrEqual(share);
  });

  it.each([[1], [401]])('changes nothing for anyone else (users from %i)', (first) => {
    for (const row of leavingReport(90, first)) {
      expect(row.timedChanged).toBe(0);
      expect(row.timedOn).toBe(row.timedOff);
      if (row.persona !== 'flexible') expect(row.leaving).toBe(0);
    }
  });

  it('shows one user by eye', () => {
    const one = leavingCase('flexible', 7);
    expect(one.leaving?.between).toEqual(['07:10', '10:30']);
    expect(one.later.every((d) => d.endsWith(' 안'))).toBe(true);
  });
});
