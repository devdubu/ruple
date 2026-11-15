import { gt, sql } from 'drizzle-orm';
import { runAccumulationJudgment } from '../accumulation/accumulation-store';
import { refreshBaselines } from '../baseline/baselines';
import { runCommuteJudgment } from '../commute/commute-store';
import type { CommuteOptions } from '../commute/judge-commute';
import * as schema from '../db/schema';
import type { Clock, DataMode, Db } from '../runtime-types';
import { runVisitJudgment } from '../visit/visit-store';
import { runAdjustmentJudgment } from '../tuning/adjustment-store';
import { createRepeater } from './repeat';

/** A row committed slightly after its received time must not fall between two passes. Judging twice is harmless. */
const OVERLAP_MS = 60_000;

/** Judgment switches read once at startup. */
export interface JudgmentOptions { commute?: CommuteOptions }

/** Judges one subject in one transaction. False means another server is judging the same subject right now. */
export async function judgeSubject(db: Db, subjectRef: string, dataMode: DataMode, now: Date,
  options: JudgmentOptions = {}): Promise<boolean> {
  return db.transaction(async (tx) => {
    const lockKey = `context-judgment:${dataMode}:${subjectRef}`;
    const { rows } = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(hashtext(${lockKey})) as locked`);
    if (!rows[0]?.locked) return false;
    await runVisitJudgment(tx, subjectRef, dataMode, now);
    await runCommuteJudgment(tx, subjectRef, dataMode, now, options.commute);
    await runAccumulationJudgment(tx, subjectRef, dataMode, now);
    await runAdjustmentJudgment(tx, subjectRef, dataMode, now);
    await refreshBaselines(tx, subjectRef, dataMode, now);
    return true;
  });
}

export interface JudgmentPass { judged: number; busy: number; failed: number }
export type JudgeSubject = typeof judgeSubject;

/**
 * Judges the subjects that received evidence since the last pass. Loaded history is left alone, so a synthetic
 * demonstration keeps the result of the clock it was judged with. A subject that failed or was busy is retried.
 */
export function createJudgmentJob(db: Db, clock: Clock, judge: JudgeSubject = judgeSubject, options: JudgmentOptions = {}) {
  let since = new Date(clock.now().getTime() - OVERLAP_MS);
  const retry = new Map<string, { subjectRef: string; dataMode: DataMode }>();

  async function runOnce(): Promise<JudgmentPass> {
    const now = clock.now();
    const received = await db.selectDistinct({ subjectRef: schema.evidence.subjectRef, dataMode: schema.evidence.dataMode })
      .from(schema.evidence).where(gt(schema.evidence.receivedAt, since));
    since = new Date(now.getTime() - OVERLAP_MS);
    const due = new Map(retry);
    for (const row of received) due.set(`${row.dataMode}:${row.subjectRef}`, { subjectRef: row.subjectRef, dataMode: row.dataMode as DataMode });
    retry.clear();

    const pass: JudgmentPass = { judged: 0, busy: 0, failed: 0 };
    for (const [key, subject] of due) {
      try {
        if (await judge(db, subject.subjectRef, subject.dataMode, now, options)) { pass.judged += 1; continue; }
        pass.busy += 1;
      } catch {
        // The error text can carry personal values, so only the count leaves this function.
        pass.failed += 1;
      }
      retry.set(key, subject);
    }
    return pass;
  }

  const repeater = createRepeater(() => runOnce().then((pass) => {
    if (pass.failed) console.warn(`Context judgment failed for ${pass.failed} subject(s); they will be retried`);
  }, () => console.warn('Context judgment pass could not read new evidence')));

  return { runOnce, ...repeater };
}

/** The job runs only when asked for: where it runs on the server is still a project lead decision. */
export function judgmentIntervalMs(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < 1) throw new Error('CONTEXT_JUDGMENT_INTERVAL_SECONDS must be a positive whole number');
  return seconds * 1000;
}

/**
 * CONTEXT_COMMUTE_LEAVING=on offers "when you leave home" on commute confirm cards. Off by default: track B cannot
 * register such a routine until it accepts the condition (proposal P1, 2026-11-12).
 */
export function judgmentOptions(leaving: string | undefined): JudgmentOptions {
  if (leaving === undefined || leaving === '' || leaving === 'off') return {};
  if (leaving !== 'on') throw new Error('CONTEXT_COMMUTE_LEAVING must be on or off');
  return { commute: { leaving: true } };
}
