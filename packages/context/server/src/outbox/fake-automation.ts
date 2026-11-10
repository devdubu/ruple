// Stand-in for track B's registration endpoint, for tests and local runs only. Behaves like the agreement A expects:
// the same commandRef always gets its first answer back.
import { stableId } from '../ids';
import type { AutomationClient, DeliveryOutcome } from './deliver-outbox';

export type FakeBehavior = 'succeed' | 'fail' | 'conflict' | 'silent';

export class FakeAutomation implements AutomationClient {
  readonly received: { eventType: string; eventKey: string }[] = [];
  private readonly answers = new Map<string, DeliveryOutcome>();

  constructor(public behavior: FakeBehavior = 'succeed') {}

  async send(event: Parameters<AutomationClient['send']>[0]): Promise<DeliveryOutcome> {
    this.received.push({ eventType: event.eventType, eventKey: event.eventKey });
    const first = this.answers.get(event.eventKey);
    if (first) return first;
    if (this.behavior === 'silent') throw new Error('fake track B did not answer');
    const answer: DeliveryOutcome = this.behavior === 'succeed'
      ? { outcome: 'succeeded', routineRef: `fake-routine-${stableId(event.eventKey).slice(0, 8)}`, routineVersion: event.eventType === 'routine_adjustment_requested' ? '2' : '1' }
      : { outcome: this.behavior === 'fail' ? 'failed' : 'conflict', reason: `fake track B: ${this.behavior}` };
    this.answers.set(event.eventKey, answer);
    return answer;
  }
}
