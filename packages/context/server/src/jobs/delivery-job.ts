import { deliverDue, type AutomationClient } from '../outbox/deliver-outbox';
import type { Clock, Db } from '../runtime-types';
import { createRepeater } from './repeat';

export const DELIVERY_INTERVAL_MS = 5_000;

/** Sends approvals and baseline updates to track B. The result of each one is already recorded on its outbox row. */
export function createDeliveryJob(db: Db, client: AutomationClient, clock: Clock) {
  async function runOnce() {
    return deliverDue(db, client, clock);
  }
  const repeater = createRepeater(async () => {
    try {
      const results = await runOnce();
      const missed = results.filter((r) => r.outcome === 'no_answer' || r.outcome === 'record_failed').length;
      if (missed) console.warn(`Context outbox: ${missed} event(s) got no answer from track B and will be retried`);
    } catch {
      console.warn('Context outbox pass could not read the queue');
    }
  });
  return { runOnce, ...repeater };
}
