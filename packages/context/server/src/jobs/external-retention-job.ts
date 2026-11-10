import { clearExpiredExternalCalls } from '../external/stored-routes';
import type { Clock, Db } from '../runtime-types';
import { createRepeater } from './repeat';

/** Answers are kept for at most 23 hours, so this interval empties them before TMAP's 24-hour limit. */
export const EXTERNAL_RETENTION_INTERVAL_MS = 15 * 60_000;

export function createExternalRetentionJob(db: Db, clock: Clock) {
  const runOnce = () => clearExpiredExternalCalls(db, clock.now());
  const repeater = createRepeater(async () => {
    try {
      await runOnce();
    } catch {
      console.warn('Context retention pass could not clear expired external answers');
    }
  });
  return { runOnce, ...repeater };
}
