import { describe, expect, it } from 'vitest';
import { deliverableDueAt } from './conditions';

describe('date sent to track B', () => {
  const now = new Date('2026-11-02T03:00:00.000Z'); // 12:00 in Seoul

  it('keeps a date still ahead', () => {
    const due = new Date('2026-11-20T00:00:00.000Z');
    expect(deliverableDueAt(due, now)).toEqual(due);
  });

  it('moves an overdue date to 09:00 Seoul time the next day', () => {
    expect(deliverableDueAt(new Date('2026-09-05T00:00:00.000Z'), now).toISOString()).toBe('2026-11-03T00:00:00.000Z');
  });

  it('counts the next day in Seoul, not in UTC', () => {
    const lateEvening = new Date('2026-11-02T16:00:00.000Z'); // 01:00 on Nov 3 in Seoul
    expect(deliverableDueAt(new Date('2026-09-05T00:00:00.000Z'), lateEvening).toISOString()).toBe('2026-11-04T00:00:00.000Z');
  });

  it('treats a date equal to now as overdue', () => {
    expect(deliverableDueAt(now, now).toISOString()).toBe('2026-11-03T00:00:00.000Z');
  });
});
