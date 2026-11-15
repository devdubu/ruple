import { describe, expect, it } from 'vitest';
import { canonical, decideCommand, requestDigest } from './command';
import {
  allowedUserCommands, canDispatchGuidance, computeExpiresAt, createPlanned, isWithinLeadTime, pendingTimeout, transition,
  type ExecutionState, type TransitionContext,
} from './execution';
import { DEFAULT_POLICY, resolvePolicy } from './policy';
import { nextDueAt, validateSchedule, type Schedule } from './schedule';
import { addMonths, instantOf, wallClock } from './time';

const at = (iso: string) => new Date(iso);
const KST = 'Asia/Seoul';

describe('time helpers', () => {
  it('reads the wall clock in the schedule time zone, not the server zone', () => {
    const w = wallClock(at('2026-11-03T22:30:00Z'), KST);
    expect(w).toMatchObject({ year: 2026, month: 11, day: 4, hour: 7, minute: 30, weekday: 3 });
  });

  it('turns a wall time back into the same instant', () => {
    expect(instantOf({ year: 2026, month: 11, day: 4, hour: 7, minute: 30 }, KST).toISOString()).toBe('2026-11-03T22:30:00.000Z');
    expect(instantOf({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, 'Europe/Berlin').toISOString()).toBe('2026-03-29T01:30:00.000Z');
  });

  it('clamps month arithmetic to the last day', () => {
    expect(addMonths({ year: 2026, month: 1, day: 31 }, 1)).toEqual({ year: 2026, month: 2, day: 28 });
    expect(addMonths({ year: 2026, month: 11, day: 30 }, 3)).toEqual({ year: 2027, month: 2, day: 28 });
  });
});

describe('schedule', () => {
  const weekdays: Schedule = { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: KST };

  it('finds the next weekday run strictly after the given instant', () => {
    // 화요일 18:30 KST → 수요일 07:30 KST
    expect(nextDueAt(weekdays, at('2026-11-03T09:30:00Z'))?.toISOString()).toBe('2026-11-03T22:30:00.000Z');
    // 금요일 07:30 KST 정각은 미포함 → 다음 월요일
    expect(nextDueAt(weekdays, at('2026-11-05T22:30:00Z'))?.toISOString()).toBe('2026-11-08T22:30:00.000Z');
    // 토요일 → 월요일
    expect(nextDueAt({ ...weekdays, days: [1] }, at('2026-11-07T03:00:00Z'))?.toISOString()).toBe('2026-11-08T22:30:00.000Z');
    // ISO 7은 일요일: 토요일 12:00 KST → 일요일 07:30 KST
    expect(nextDueAt({ ...weekdays, days: [7] }, at('2026-11-07T03:00:00Z'))?.toISOString()).toBe('2026-11-07T22:30:00.000Z');
  });

  it('matches the mockup store for the same inputs', () => {
    const tuesdayEvening = at('2026-11-03T18:30:00+09:00');
    expect(nextDueAt({ type: 'weekly', days: [1, 3, 5], time: '21:00', tz: KST }, tuesdayEvening)?.toISOString())
      .toBe(new Date('2026-11-04T21:00:00+09:00').toISOString());
    expect(nextDueAt({ type: 'weekly', days: [1, 2, 3, 4, 5], time: '18:30', tz: KST }, tuesdayEvening)?.toISOString())
      .toBe(new Date('2026-11-04T18:30:00+09:00').toISOString());
  });

  it('steps interval schedules from the anchor by whole periods', () => {
    const carWash: Schedule = { type: 'interval', every: { months: 3 }, anchor: '2026-08-01', time: '10:00', tz: KST };
    expect(nextDueAt(carWash, at('2026-08-01T05:00:00Z'))?.toISOString()).toBe('2026-11-01T01:00:00.000Z');
    expect(nextDueAt(carWash, at('2026-11-01T01:00:00Z'))?.toISOString()).toBe('2027-02-01T01:00:00.000Z');
    const biweekly: Schedule = { type: 'interval', every: { days: 14 }, anchor: '2026-11-01', time: '09:00', tz: KST };
    expect(nextDueAt(biweekly, at('2026-11-20T00:00:00Z'))?.toISOString()).toBe('2026-11-29T00:00:00.000Z');
  });

  it('returns null for a passed one-off run and for state schedules', () => {
    expect(nextDueAt({ type: 'once', at: '2026-11-20T09:00:00+09:00' }, at('2026-11-19T00:00:00Z'))?.toISOString()).toBe('2026-11-20T00:00:00.000Z');
    expect(nextDueAt({ type: 'once', at: '2026-11-20T09:00:00+09:00' }, at('2026-11-20T00:00:00Z'))).toBeNull();
    expect(nextDueAt({ type: 'state', when: { metric: 'odometer_km', gte_since_last: 5000 } }, at('2026-11-20T00:00:00Z'))).toBeNull();
  });

  it('rejects malformed schedules', () => {
    expect(() => validateSchedule({ type: 'weekly', days: [0], time: '07:30', tz: KST })).toThrow();
    expect(() => validateSchedule({ type: 'weekly', days: [8], time: '07:30', tz: KST })).toThrow();
    expect(() => validateSchedule({ type: 'weekly', days: [1], time: '7:30', tz: KST })).toThrow();
    expect(() => validateSchedule({ type: 'weekly', days: [1], time: '07:30', tz: 'Mars/Olympus' })).toThrow();
    expect(() => validateSchedule({ type: 'interval', every: {}, anchor: '2026-08-01', time: '10:00', tz: KST })).toThrow();
    expect(() => validateSchedule({ type: 'interval', every: { months: 1 }, anchor: '2026-02-30', time: '10:00', tz: KST })).toThrow();
    expect(validateSchedule({ type: 'weekly', days: [5, 1, 1], time: '07:30', tz: KST })).toEqual({ type: 'weekly', days: [1, 5], time: '07:30', tz: KST });
  });
});

describe('notification policy', () => {
  it('fills missing columns with the track B defaults', () => {
    expect(resolvePolicy(null)).toEqual(DEFAULT_POLICY);
    expect(resolvePolicy({ snoozeS: 3600, leadTimeS: null, maxSnoozes: -1 })).toMatchObject({ snoozeS: 3600, leadTimeS: 600, maxSnoozes: 3 });
  });
});

describe('execution transitions', () => {
  const due = at('2026-11-04T07:30:00+09:00');
  const base = (): ExecutionState => createPlanned({
    id: 'exec-1', routineId: 'routine-1', routineVersion: 1, dueAt: due, expiresAt: computeExpiresAt(due, null), now: at('2026-11-03T22:00:00Z'),
  }).execution;
  const ctx = (now: string, actionType: 'navigate' | 'notify' = 'navigate'): TransitionContext => ({ now: at(now), actionType, policy: DEFAULT_POLICY });
  const step = (state: ExecutionState, command: Parameters<typeof transition>[1], c: TransitionContext) => {
    const result = transition(state, command, c);
    if (!result.ok) throw new Error(`unexpected ${result.code} from ${state.status} on ${command.type}`);
    return result;
  };

  it('expires three hours after the due time or at the next run, whichever is earlier', () => {
    expect(computeExpiresAt(due, null).toISOString()).toBe('2026-11-04T01:30:00.000Z');
    expect(computeExpiresAt(due, at('2026-11-04T09:00:00+09:00')).toISOString()).toBe('2026-11-04T00:00:00.000Z');
  });

  it('walks the happy path and records one event per step', () => {
    let state = base();
    expect(isWithinLeadTime(state, at('2026-11-03T22:19:00Z'), DEFAULT_POLICY)).toBe(false);
    expect(isWithinLeadTime(state, at('2026-11-03T22:20:00Z'), DEFAULT_POLICY)).toBe(true);
    const path = [
      { type: 'mark_due' }, { type: 'request_issued', vehicleActionRef: 'va-1' },
      { type: 'vehicle_report', status: 'accepted', reportRef: 'r1' },
      { type: 'vehicle_report', status: 'in_progress', reportRef: 'r2', reportedAt: at('2026-11-03T22:31:00Z') },
      { type: 'vehicle_report', status: 'succeeded', reportRef: 'r3' },
    ] as const;
    const seen: string[] = [];
    for (const command of path) {
      const result = step(state, command, ctx('2026-11-03T22:32:00Z'));
      seen.push(`${result.event.fromStatus}>${result.event.toStatus}:${result.event.source}`);
      state = result.execution;
    }
    expect(seen).toEqual([
      'planned>due:system', 'due>requested:system', 'requested>accepted:vehicle_report',
      'accepted>in_progress:vehicle_report', 'in_progress>succeeded:vehicle_report',
    ]);
    expect(state.vehicleActionRef).toBe('va-1');
  });

  it('keeps the reported time as the event time but the server time as received', () => {
    const requested = step(step(base(), { type: 'mark_due' }, ctx('2026-11-03T22:20:00Z')).execution, { type: 'request_issued' }, ctx('2026-11-03T22:20:00Z')).execution;
    const result = step(requested, { type: 'vehicle_report', status: 'accepted', reportRef: 'r1', reportedAt: at('2026-11-03T22:20:30Z') }, ctx('2026-11-03T22:20:45Z'));
    expect(result.event.at.toISOString()).toBe('2026-11-03T22:20:30.000Z');
    expect(result.event.receivedAt.toISOString()).toBe('2026-11-03T22:20:45.000Z');
  });

  it('rejects out-of-order reports as conflicts without changing state', () => {
    const planned = base();
    const result = transition(planned, { type: 'vehicle_report', status: 'succeeded', reportRef: 'r9' }, ctx('2026-11-03T22:20:00Z'));
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(planned.status).toBe('planned');
  });

  it('distinguishes a reported failure from silence', () => {
    const c = ctx('2026-11-03T22:20:00Z');
    let state = step(step(base(), { type: 'mark_due' }, c).execution, { type: 'request_issued' }, c).execution;
    state = step(state, { type: 'vehicle_report', status: 'in_progress', reportRef: 'r1' }, c).execution;
    expect(pendingTimeout(state, at('2026-11-04T01:19:00Z'))).toBeNull();
    expect(pendingTimeout(state, at('2026-11-04T01:20:00Z'))).toEqual({ type: 'mark_unconfirmed' });
    expect(step(state, { type: 'mark_unconfirmed' }, ctx('2026-11-04T01:20:00Z')).execution.status).toBe('unconfirmed');
    const failed = step(state, { type: 'vehicle_report', status: 'failed', reportRef: 'r2', errorDetail: 'NAVI_UNAVAILABLE' }, c);
    expect(failed.execution).toMatchObject({ status: 'failed', lastError: 'NAVI_UNAVAILABLE' });
    expect(failed.event.payload).toEqual({ errorDetail: 'NAVI_UNAVAILABLE' });
  });

  it('expires an unaccepted request after the window and refuses early expiry', () => {
    const c = ctx('2026-11-03T22:20:00Z');
    const requested = step(step(base(), { type: 'mark_due' }, c).execution, { type: 'request_issued' }, c).execution;
    expect(pendingTimeout(requested, at('2026-11-04T01:29:59Z'))).toBeNull();
    expect(transition(requested, { type: 'expire' }, ctx('2026-11-04T01:29:59Z'))).toMatchObject({ ok: false, code: 'not_yet' });
    expect(pendingTimeout(requested, at('2026-11-04T01:30:00Z'))).toEqual({ type: 'expire' });
    expect(step(requested, { type: 'expire' }, ctx('2026-11-04T01:30:00Z')).execution.status).toBe('expired');
  });

  it('snoozes a reminder at most three times by default, wakes it at the snoozed time, and never snoozes a guidance run', () => {
    // 길안내 건은 연기 간격(7일)이 매일 도는 길안내를 멈추게 하므로 예정 단계에서도 받지 않습니다.
    expect(transition(base(), { type: 'snooze', commandRef: 'cmd-nav' }, ctx('2026-11-03T22:20:00Z'))).toMatchObject({ ok: false, code: 'conflict' });
    expect(allowedUserCommands(base(), at('2026-11-03T22:20:00Z'), DEFAULT_POLICY, 'navigate').snooze).toBe(false);
    expect(allowedUserCommands(base(), at('2026-11-03T22:20:00Z'), DEFAULT_POLICY, 'notify').snooze).toBe(true);
    let state = base();
    for (let i = 1; i <= 3; i += 1) {
      state = step(state, { type: 'snooze', commandRef: `cmd-${i}` }, ctx('2026-11-03T22:20:00Z', 'notify')).execution;
      expect(state).toMatchObject({ status: 'snoozed', snoozeCount: i });
      expect(state.snoozedUntil?.toISOString()).toBe('2026-11-10T22:20:00.000Z');
      state = step(state, { type: 'wake' }, ctx('2026-11-10T22:20:00Z', 'notify')).execution;
      expect(state.status).toBe('planned');
      expect(state.dueAt.toISOString()).toBe('2026-11-10T22:20:00.000Z');
    }
    expect(transition(state, { type: 'snooze', commandRef: 'cmd-4' }, ctx('2026-11-10T22:21:00Z', 'notify'))).toMatchObject({ ok: false, code: 'snooze_limit' });
    expect(pendingTimeout({ ...state, status: 'snoozed', snoozedUntil: at('2026-11-17T00:00:00Z') }, at('2026-11-16T00:00:00Z'))).toBeNull();
  });

  it('retries a failed run by bumping attempt, but not after the retry window', () => {
    const c = ctx('2026-11-03T22:20:00Z');
    let state = step(step(base(), { type: 'mark_due' }, c).execution, { type: 'request_issued', vehicleActionRef: 'va-1' }, c).execution;
    state = step(state, { type: 'vehicle_report', status: 'failed', reportRef: 'r1' }, c).execution;
    const retried = step(state, { type: 'retry', commandRef: 'cmd-retry' }, ctx('2026-11-03T22:40:00Z')).execution;
    expect(retried).toMatchObject({ status: 'due', attempt: 1, vehicleActionRef: null, lastError: null });
    expect(retried.expiresAt?.toISOString()).toBe('2026-11-04T01:40:00.000Z');
    expect(transition(state, { type: 'retry', commandRef: 'cmd-late' }, ctx('2026-11-04T01:30:00Z'))).toMatchObject({ ok: false, code: 'retry_window_passed' });
    expect(transition(base(), { type: 'retry', commandRef: 'cmd-x' }, c)).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('cancels planned runs directly but waits for the vehicle once requested', () => {
    const c = ctx('2026-11-03T22:20:00Z');
    const skipped = step(base(), { type: 'cancel', reason: 'user_skip', commandRef: 'cmd-skip' }, c);
    expect(skipped.execution).toMatchObject({ status: 'cancelled', cancelReason: 'user_skip' });
    expect(skipped.event.source).toBe('user');
    const changed = step(base(), { type: 'cancel', reason: 'routine_changed' }, c);
    expect(changed.event.source).toBe('system');
    const requested = step(step(base(), { type: 'mark_due' }, c).execution, { type: 'request_issued' }, c).execution;
    expect(transition(requested, { type: 'cancel', reason: 'user_cancel', commandRef: 'cmd-c' }, c)).toMatchObject({ ok: false, code: 'conflict' });
    expect(transition(requested, { type: 'snooze', commandRef: 'cmd-s' }, c)).toMatchObject({ ok: false, code: 'conflict' });
    expect(step(requested, { type: 'vehicle_report', status: 'cancelled', reportRef: 'r1' }, c).execution).toMatchObject({ status: 'cancelled', cancelReason: 'user_cancel' });
    expect(step(requested, { type: 'cancel', reason: 'consent_revoked' }, c).execution.cancelReason).toBe('consent_revoked');
    // 알림 건은 차량 동작이 없어 전달된 뒤에도 바로 취소됩니다.
    const n = ctx('2026-11-03T22:20:00Z', 'notify');
    expect(step(requested, { type: 'cancel', reason: 'user_cancel', commandRef: 'cmd-c' }, n).execution).toMatchObject({ status: 'cancelled', cancelReason: 'user_cancel' });
  });

  it('keeps a delivered reminder open as accepted, lets the user snooze it, and expires it untouched', () => {
    const c = ctx('2026-11-03T22:20:00Z', 'notify');
    const requested = step(step(base(), { type: 'mark_due' }, c).execution, { type: 'request_issued', presentationRef: 'pr-1' }, c).execution;
    expect(transition(requested, { type: 'vehicle_report', status: 'accepted', reportRef: 'r1' }, c)).toMatchObject({ ok: false, code: 'conflict' });
    const delivered = step(requested, { type: 'delivery_receipt', status: 'delivered', reportRef: 'd1' }, c);
    expect(delivered.execution.status).toBe('accepted');
    expect(delivered.event.source).toBe('delivery_receipt');
    expect(step(requested, { type: 'delivery_receipt', status: 'undelivered', reportRef: 'd2', detail: 'no device' }, c).execution).toMatchObject({ status: 'failed', lastError: 'no device' });
    expect(transition(requested, { type: 'delivery_receipt', status: 'delivered', reportRef: 'd3' }, ctx('2026-11-03T22:20:00Z', 'navigate'))).toMatchObject({ ok: false, code: 'conflict' });
    // 전달 전(requested)이든 뒤(accepted)든 알림은 "다음에"로 연기할 수 있다. 길안내 건은 그대로 막힌다.
    expect(step(requested, { type: 'snooze', commandRef: 'cmd-a' }, c).execution).toMatchObject({ status: 'snoozed', snoozeCount: 1 });
    expect(step(delivered.execution, { type: 'snooze', commandRef: 'cmd-b' }, c).execution).toMatchObject({ status: 'snoozed', snoozeCount: 1 });
    expect(allowedUserCommands(delivered.execution, at('2026-11-03T22:20:00Z'), c.policy, 'notify').snooze).toBe(true);
    expect(allowedUserCommands(delivered.execution, at('2026-11-03T22:20:00Z'), c.policy, 'navigate').snooze).toBe(false);
    // 손대지 않은 전달 건은 만료 시각에 지남. 길안내 건의 accepted는 시계로 끝내지 않는다.
    const expiry = delivered.execution.expiresAt!;
    expect(pendingTimeout(delivered.execution, new Date(expiry.getTime() - 1), 'notify')).toBeNull();
    expect(pendingTimeout(delivered.execution, expiry, 'notify')).toEqual({ type: 'expire' });
    expect(pendingTimeout(delivered.execution, expiry, 'navigate')).toBeNull();
    expect(step(delivered.execution, { type: 'expire' }, ctx(expiry.toISOString(), 'notify')).execution.status).toBe('expired');
    expect(transition({ ...delivered.execution, status: 'accepted' }, { type: 'expire' }, ctx(expiry.toISOString(), 'navigate'))).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('allows only one guidance per vehicle at a time', () => {
    expect(canDispatchGuidance(['succeeded', 'cancelled', 'planned'])).toBe(true);
    expect(canDispatchGuidance(['succeeded', 'in_progress'])).toBe(false);
    expect(canDispatchGuidance(['requested'])).toBe(false);
  });
});

describe('command deduplication', () => {
  it('hashes the same request regardless of key order', () => {
    expect(canonical({ b: 1, a: [1, { d: 2, c: null }], e: undefined })).toBe('{"a":[1,{"c":null,"d":2}],"b":1}');
    expect(requestDigest({ routineId: 'r', time: '07:30' })).toBe(requestDigest({ time: '07:30', routineId: 'r' }));
    expect(requestDigest({ time: '07:30' })).not.toBe(requestDigest({ time: '07:31' }));
  });

  it('processes new commands, replays identical ones and rejects changed ones', () => {
    const digest = requestDigest({ time: '07:30' });
    expect(decideCommand(null, digest)).toEqual({ kind: 'process' });
    expect(decideCommand({ commandRef: 'c1', requestDigest: digest, result: { ok: true } }, digest)).toEqual({ kind: 'replay', result: { ok: true } });
    expect(decideCommand({ commandRef: 'c1', requestDigest: 'other', result: {} }, digest)).toEqual({ kind: 'reject', reason: 'digest_mismatch' });
  });
});
