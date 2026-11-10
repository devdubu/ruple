import { deliverDue, type AutomationClient } from '../outbox/deliver-outbox';
import type { OutboxEventType } from '../outbox/events';
import type { Clock, Db } from '../runtime-types';
import { createRepeater } from './repeat';

export const DELIVERY_INTERVAL_MS = 5_000;

/** Baseline updates stay queued until track B has an endpoint for them (draft automation-routines 0.2.0). */
const DELIVERED_TYPES: OutboxEventType[] = ['routine_approval_requested'];

/** Sends approved proposals to track B. The result of each one is already recorded on its outbox row. */
export function createDeliveryJob(db: Db, client: AutomationClient, clock: Clock) {
  async function runOnce() {
    return deliverDue(db, client, clock, undefined, DELIVERED_TYPES);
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
