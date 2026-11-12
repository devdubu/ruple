import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRoutineStore } from '../routines/memory-store';
import { RoutineError, RoutineService, type Actor } from '../routines/service';
import { runEvaluationCycle } from '../scheduler/evaluate';
import { ExecutionService, type ExecutionView } from './service';

// interaction이 전해 주는 차량 보고·전달 결과가 실행 건 상태를 움직이는지. 순서가 어긋나면 거부하고, 같은 보고는 한 번만 반영합니다.
const KST = 'Asia/Seoul';
const actor: Actor = { subjectRef: 'dev-user', deviceRef: 'dev-phone', vehicleRef: 'dev-vehicle', dataMode: 'test' };
const office = { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' };

describe('ExecutionService.applyReport', () => {
  let store: MemoryRoutineStore;
  let service: ExecutionService;
  let nowIso = '2026-11-03T09:00:00.000Z';
  const clock = { now: () => new Date(nowIso) };
  const failure = async (promise: Promise<unknown>) => {
    try { await promise; } catch (error) { return error instanceof RoutineError ? error.code : error; }
    throw new Error('expected failure');
  };
  const view = (result: { body: unknown }) => result.body as ExecutionView;

  beforeEach(async () => {
    store = new MemoryRoutineStore(); service = new ExecutionService(store, clock); nowIso = '2026-11-03T09:00:00.000Z';
  });

  async function requested(action: { type: 'navigate' } | { type: 'notify'; message?: string }, source: 'manual' | 'proposal' = 'manual') {
    await new RoutineService(store, clock).create(actor, {
      commandRef: 'cmd-1', kind: 'movement', source, approvedFrom: source === 'manual' ? 'phone' : null, action, target: office,
      ...(source === 'proposal' ? { proposalRef: 'f2275c27-efda-5c8a-a960-d531fadf7a7f', proposalVersion: 1 } : {}),
      schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: KST },
    });
    nowIso = '2026-11-03T22:25:00.000Z';
    await runEvaluationCycle(store, clock);
    const execution = store.snapshot().executions[0];
    expect(execution.status).toBe('requested');
    return execution.id;
  }

  it('moves a guidance run through accepted, in progress and finished with the report time on the timeline', async () => {
    const id = await requested({ type: 'navigate' });
    const accepted = await service.applyReport(actor, id, { reportRef: 'report-1', kind: 'vehicle_report', status: 'accepted', reportedAt: '2026-11-03T22:25:03.000Z' });
    expect(accepted.status).toBe(200);
    expect(view(accepted)).toMatchObject({ status: 'accepted', allowed: { snooze: false, cancel: true, retry: false, confirmNow: false } });
    expect(view(accepted).timeline?.at(-1)).toEqual({ status: 'accepted', at: '2026-11-03T22:25:03.000Z', source: 'vehicle_report' });

    // 같은 보고가 다시 와도 상태는 그대로이고 200입니다.
    expect(view(await service.applyReport(actor, id, { reportRef: 'report-1', kind: 'vehicle_report', status: 'accepted' })).status).toBe('accepted');
    expect(store.snapshot().events.filter((e) => e.reportRef === 'report-1')).toHaveLength(1);

    expect(await failure(service.applyReport(actor, id, { reportRef: 'report-2', kind: 'vehicle_report', status: 'succeeded' }))).toBe('state_conflict');
    expect(view(await service.applyReport(actor, id, { reportRef: 'report-3', kind: 'vehicle_report', status: 'in_progress' })).status).toBe('in_progress');
    expect(view(await service.applyReport(actor, id, { reportRef: 'report-4', kind: 'vehicle_report', status: 'succeeded' })).status).toBe('succeeded');
    expect(await failure(service.applyReport({ ...actor, subjectRef: 'other' }, id, { reportRef: 'report-5', kind: 'vehicle_report', status: 'failed' }))).toBe('not_found');
  });

  it('records a vehicle failure with its detail and refuses delivery receipts for guidance runs', async () => {
    const id = await requested({ type: 'navigate' });
    const failed = view(await service.applyReport(actor, id, { reportRef: 'report-1', kind: 'vehicle_report', status: 'failed', detail: 'NAV_UNAVAILABLE' }));
    expect(failed).toMatchObject({ status: 'failed', lastError: 'NAV_UNAVAILABLE', allowed: { retry: true } });
    expect(await failure(service.applyReport(actor, id, { reportRef: 'report-2', kind: 'delivery_receipt', status: 'delivered' }))).toBe('state_conflict');
    expect(await failure(service.applyReport(actor, id, { reportRef: 'bad ref', kind: 'vehicle_report', status: 'accepted' }))).toBe('invalid');
  });

  it('queues the outcome of a run from a track A proposal as a reaction, but not for a routine registered by hand', async () => {
    const id = await requested({ type: 'navigate' }, 'proposal');
    await service.applyReport(actor, id, { reportRef: 'report-1', kind: 'vehicle_report', status: 'in_progress' });
    await service.applyReport(actor, id, { reportRef: 'report-2', kind: 'vehicle_report', status: 'succeeded', reportedAt: '2026-11-03T22:50:00.000Z' });
    const reactions = store.snapshot().outbox.filter((o) => o.eventType === 'RoutineReaction').map((o) => o.payload);
    expect(reactions).toEqual([{ routineId: expect.any(String), routineVersion: 1, subjectRef: 'dev-user', reaction: 'execution_succeeded', occurredAt: '2026-11-03T22:50:00.000Z' }]);

    store = new MemoryRoutineStore(); service = new ExecutionService(store, clock); nowIso = '2026-11-03T09:00:00.000Z';
    const manual = await requested({ type: 'navigate' });
    await service.applyReport(actor, manual, { reportRef: 'report-3', kind: 'vehicle_report', status: 'failed', detail: 'NAV_UNAVAILABLE' });
    expect(store.snapshot().outbox.filter((o) => o.eventType === 'RoutineReaction')).toHaveLength(0);
  });

  it('cancels a delivered reminder right away because no vehicle has to confirm it', async () => {
    const id = await requested({ type: 'notify', message: '세차한 지 3개월이 지났어요' });
    expect(view(await service.applyReport(actor, id, { reportRef: 'delivery-c', kind: 'delivery_receipt', status: 'delivered' })).status).toBe('accepted');
    const cancelled = await service.cancel(actor, id, { commandRef: 'cmd-cancel' });
    expect(cancelled.status).toBe(200);
    expect(view(cancelled)).toMatchObject({ status: 'cancelled', cancelReason: 'user_cancel', cancelRequestedAt: null, allowed: { cancel: false } });
    expect(store.snapshot().outbox.map((o) => o.eventType)).not.toContain('ExecutionCancelRequested');
  });

  it('keeps a reminder run open as accepted when the screen reports delivery, with snooze still allowed, and fails it when undelivered', async () => {
    const id = await requested({ type: 'notify', message: '세차한 지 3개월이 지났어요' });
    const delivered = view(await service.applyReport(actor, id, { reportRef: 'delivery-1', kind: 'delivery_receipt', status: 'delivered' }));
    expect(delivered).toMatchObject({ status: 'accepted', allowed: { snooze: true, cancel: true, confirmNow: false } });
    expect(await failure(service.applyReport(actor, id, { reportRef: 'report-x', kind: 'vehicle_report', status: 'accepted' }))).toBe('state_conflict');
    expect(view(await service.snooze(actor, id, { commandRef: 'later-1' })).status).toBe('snoozed');
    store = new MemoryRoutineStore(); service = new ExecutionService(store, clock); nowIso = '2026-11-03T09:00:00.000Z';
    const other = await requested({ type: 'notify' });
    expect(view(await service.applyReport(actor, other, { reportRef: 'delivery-2', kind: 'delivery_receipt', status: 'undelivered', detail: 'no device' }))).toMatchObject({ status: 'failed', lastError: 'no device' });
  });
});
