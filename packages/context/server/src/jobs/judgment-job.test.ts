// Scheduling rules of the judgment job, without a database. The database side is in judgment-job.db.test.ts.
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../runtime-types';
import { createJudgmentJob, judgmentIntervalMs, judgmentOptions, type JudgeSubject } from './judgment-job';

const clockAt = { value: new Date('2026-11-09T01:00:00.000Z') };
const clock = { now: () => clockAt.value };

/** A database that answers the one "who received evidence" query with what the test queued. */
function fakeDb(batches: { subjectRef: string; dataMode: string }[][]) {
  return { selectDistinct: () => ({ from: () => ({ where: async () => batches.shift() ?? [] }) }) } as unknown as Db;
}
const user = { subjectRef: 'u1', dataMode: 'test' };

describe('judgment job', () => {
  it('judges a subject once for one batch of new evidence', async () => {
    const judge = vi.fn<JudgeSubject>(async () => true);
    const job = createJudgmentJob(fakeDb([[user, user]]), clock, judge);
    expect(await job.runOnce()).toEqual({ judged: 1, busy: 0, failed: 0 });
    expect(await job.runOnce()).toEqual({ judged: 0, busy: 0, failed: 0 });
    expect(judge).toHaveBeenCalledOnce();
  });

  it('retries a failed subject on the next pass without new evidence', async () => {
    const judge = vi.fn<JudgeSubject>().mockRejectedValueOnce(new Error('name of a place')).mockResolvedValue(true);
    const job = createJudgmentJob(fakeDb([[user]]), clock, judge);
    expect(await job.runOnce()).toEqual({ judged: 0, busy: 0, failed: 1 });
    expect(await job.runOnce()).toEqual({ judged: 1, busy: 0, failed: 0 });
    expect(await job.runOnce()).toEqual({ judged: 0, busy: 0, failed: 0 });
  });

  it('retries a subject another server was judging', async () => {
    const judge = vi.fn<JudgeSubject>().mockResolvedValueOnce(false).mockResolvedValue(true);
    const job = createJudgmentJob(fakeDb([[user]]), clock, judge);
    expect(await job.runOnce()).toEqual({ judged: 0, busy: 1, failed: 0 });
    expect(await job.runOnce()).toEqual({ judged: 1, busy: 0, failed: 0 });
  });

  it('keeps one failing subject from stopping the others', async () => {
    const judge = vi.fn<JudgeSubject>(async (_db, subjectRef) => { if (subjectRef === 'u1') throw new Error('x'); return true; });
    const job = createJudgmentJob(fakeDb([[user, { subjectRef: 'u2', dataMode: 'test' }]]), clock, judge);
    expect(await job.runOnce()).toEqual({ judged: 1, busy: 0, failed: 1 });
  });

  it('runs on its interval and stops', async () => {
    vi.useFakeTimers();
    try {
      const judge = vi.fn<JudgeSubject>(async () => true);
      const job = createJudgmentJob(fakeDb([[user], [user], [user]]), clock, judge);
      job.start(1000);
      await vi.advanceTimersByTimeAsync(2000);
      expect(judge).toHaveBeenCalledTimes(2);
      await job.stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(judge).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});

describe('job interval setting', () => {
  it('is off unless asked for', () => {
    expect(judgmentIntervalMs(undefined)).toBeUndefined();
    expect(judgmentIntervalMs('')).toBeUndefined();
  });
  it('reads whole seconds', () => { expect(judgmentIntervalMs('30')).toBe(30_000); });
  it.each(['0', '-1', '1.5', 'often'])('refuses %s', (value) => { expect(() => judgmentIntervalMs(value)).toThrow(); });
});

describe('leaving-home switch', () => {
  it('is off unless turned on', () => {
    expect(judgmentOptions(undefined)).toEqual({});
    expect(judgmentOptions('')).toEqual({});
    expect(judgmentOptions('off')).toEqual({});
    expect(judgmentOptions('on')).toEqual({ commute: { leaving: true } });
  });
  it.each(['yes', 'true', 'ON'])('refuses %s', (value) => { expect(() => judgmentOptions(value)).toThrow(); });
});
