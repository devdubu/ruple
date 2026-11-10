// The delivery job on the local database: approvals go out, events track B cannot receive yet stay queued.
// Rows are removed afterwards. Skipped without CONTEXT_DATABASE_URL.
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { FakeAutomation } from '../outbox/fake-automation';
import { createDeliveryJob } from './delivery-job';

const url = process.env.CONTEXT_DATABASE_URL;
const now = new Date('2026-11-10T00:00:00.000Z');
const ids = { approval: '00000000-0000-4000-8000-0000000000a1', baseline: '00000000-0000-4000-8000-0000000000a2' };
const row = (id: string, eventType: string) => ({
  id, subjectRef: 'synthetic-delivery-01', dataMode: 'test', eventType, eventKey: `delivery-job-test:${id}`, aggregateRef: id,
  payload: {}, target: 'automation', status: 'pending', attempts: 0, nextAttemptAt: now, createdAt: now,
});

describe.skipIf(!url)('delivery job on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  const remove = () => resource.db.delete(schema.outboxEvent).where(inArray(schema.outboxEvent.id, Object.values(ids)));

  beforeAll(async () => { resource = createDatabase(url!); await remove(); });
  afterAll(async () => { await remove(); await resource.close(); });

  it('sends approvals and leaves baseline updates queued', async () => {
    await resource.db.insert(schema.outboxEvent).values([row(ids.approval, 'routine_approval_requested'), row(ids.baseline, 'baseline_updated')]);
    const b = new FakeAutomation();
    await createDeliveryJob(resource.db, b, { now: () => now }).runOnce();

    expect(b.received.filter((e) => e.eventKey.startsWith('delivery-job-test:')).map((e) => e.eventType)).toEqual(['routine_approval_requested']);
    const rows = await resource.db.select().from(schema.outboxEvent).where(inArray(schema.outboxEvent.id, Object.values(ids)));
    expect(Object.fromEntries(rows.map((r) => [r.eventType, r.status]))).toEqual({ routine_approval_requested: 'delivered', baseline_updated: 'pending' });
  });
});
