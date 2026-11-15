import { describe, expect, it } from 'vitest';
import { rejectionReport, simulateRejection, type RejectionCase, type RejectionPolicy } from './rejection';

describe('after a rejected commute (simulated)', () => {
  const rows = (first: number) => {
    const report = rejectionReport(200, first);
    return (c: RejectionCase, policy: RejectionPolicy) => report.find((r) => r.case === c && r.policy === policy)!;
  };

  // Measured 2026-11-12: steady users are all served on day 10 and loose ones on day 14 (old rule: day 91). One loose
  // user in 200 (seeds from 401) is turned down twice and blocked, where the old rule blocked none.
  it.each([[1], [401]])('serves a user who turned down a wrong time within two weeks (users from %i)', (first) => {
    const row = rows(first);
    expect(row('wrong_time', 'current')).toMatchObject({ served: 200, blocked: 0 });
    expect(row('wrong_time', 'current').medianDaysToServe).toBeLessThanOrEqual(10);
    expect(row('wrong_time_loose', 'current').blocked).toBeLessThanOrEqual(2);
    expect(row('wrong_time_loose', 'current').medianDaysToServe).toBeLessThanOrEqual(14);
    for (const c of ['wrong_time', 'wrong_time_loose'] as const) expect(row(c, 'hold_90').medianDaysToServe).toBeGreaterThanOrEqual(90);
  });

  it.each([[1], [401]])('asks a user who does not want it no more often than before (users from %i)', (first) => {
    const row = rows(first);
    for (const c of ['not_needed', 'not_needed_shifted'] as const) {
      expect(row(c, 'current').questionsPerUser).toBe(row(c, 'hold_90').questionsPerUser);
      expect(row(c, 'current').questionsPerUser).toBeLessThanOrEqual(2);
    }
  });

  it('is the same for the same user', () => {
    expect(simulateRejection('wrong_time', 'current', 3)).toEqual(simulateRejection('wrong_time', 'current', 3));
  });
});
