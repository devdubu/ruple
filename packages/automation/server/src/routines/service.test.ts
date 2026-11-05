import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRoutineStore } from './memory-store';
import { RoutineError, RoutineService, type Actor, type CreateRoutineInput } from './service';

const KST = 'Asia/Seoul';
const actor: Actor = { subjectRef: 'dev-user', deviceRef: 'dev-phone', vehicleRef: 'dev-vehicle', dataMode: 'test' };
const office = { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2', category: 'OFFICE' as const };
const commute = (commandRef: string, extra: Partial<CreateRoutineInput> = {}): CreateRoutineInput => ({
  commandRef, kind: 'movement', target: office, schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: KST },
  action: { type: 'navigate' }, source: 'manual', approvedFrom: 'phone', ...extra,
});

describe('RoutineService', () => {
  let store: MemoryRoutineStore;
  let service: RoutineService;
  // 화요일 2026-11-03 18:00 KST
  let nowIso = '2026-11-03T09:00:00.000Z';
  const clock = { now: () => new Date(nowIso) };

  beforeEach(() => { store = new MemoryRoutineStore(); service = new RoutineService(store, clock); nowIso = '2026-11-03T09:00:00.000Z'; });

  const failure = async (promise: Promise<unknown>) => {
    try { await promise; } catch (error) { return error instanceof RoutineError ? error.code : error; }
    throw new Error('expected failure');
  };

  it('creates a routine with a default name and plans the next run', async () => {
    const result = await service.create(actor, commute('cmd-1'));
    expect(result.status).toBe(201);
    const body = result.body as { id: string; name: string; version: number; status: string; nextRunAt: string };
    expect(body).toMatchObject({ name: '회사까지 길안내', version: 1, status: 'active' });
    expect(body.nextRunAt).toBe('2026-11-03T22:30:00.000Z');
    const snapshot = store.snapshot();
    expect(snapshot.executions).toHaveLength(1);
    expect(snapshot.executions[0]).toMatchObject({ status: 'planned', subjectRef: 'dev-user', vehicleRef: 'dev-vehicle', dataMode: 'test', routineVersion: 1 });
    expect(snapshot.executions[0].expiresAt?.toISOString()).toBe('2026-11-04T01:30:00.000Z');
    expect(snapshot.events).toHaveLength(1);
    expect(snapshot.outbox.map((o) => o.eventType)).toEqual(['RoutineStateChanged']);
    expect(snapshot.receipts).toHaveLength(1);
  });

  it('replays an identical command and rejects a changed one with the same key', async () => {
    const first = await service.create(actor, commute('cmd-1'));
    const again = await service.create(actor, commute('cmd-1'));
    expect(again).toEqual(first);
    expect(store.snapshot().routines).toHaveLength(1);
    expect(await failure(service.create(actor, commute('cmd-1', { name: '다른 이름' })))).toBe('command_mismatch');
  });

  it('refuses to approve the same proposal twice', async () => {
    await service.create(actor, commute('cmd-1', { source: 'proposal', proposalRef: 'proposal-commute-am', proposalVersion: 1 }));
    expect(await failure(service.create(actor, commute('cmd-2', { source: 'proposal', proposalRef: 'proposal-commute-am', proposalVersion: 1 })))).toBe('state_conflict');
    expect(await failure(service.create(actor, commute('cmd-3', { source: 'proposal' })))).toBe('invalid');
  });

  it('rejects malformed schedules, targets and actions before saving anything', async () => {
    expect(await failure(service.create(actor, commute('cmd-1', { schedule: { type: 'weekly', days: [0], time: '07:30', tz: KST } })))).toBe('invalid');
    expect(await failure(service.create(actor, commute('cmd-2', { target: { name: '회사' } })))).toBe('invalid');
    expect(await failure(service.create(actor, commute('cmd-3', { kind: 'state', target: { subject: 'engine_oil' }, action: { type: 'navigate' } })))).toBe('invalid');
    expect(store.snapshot().routines).toHaveLength(0);
    expect(store.snapshot().receipts).toHaveLength(0);
  });

  it('creates a new version on schedule change and cancels the stale planned run', async () => {
    const created = await service.create(actor, commute('cmd-1'));
    const id = (created.body as { id: string }).id;
    expect(await failure(service.update(actor, id, { commandRef: 'cmd-2', seenVersion: 2, name: 'x' }))).toBe('version_conflict');
    const renamed = await service.update(actor, id, { commandRef: 'cmd-3', seenVersion: 1, name: '출근' });
    expect(renamed.body).toMatchObject({ name: '출근', version: 1 });
    const updated = await service.update(actor, id, { commandRef: 'cmd-4', seenVersion: 1, schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:20', tz: KST }, changeNote: '10분 앞당김' });
    expect(updated.body).toMatchObject({ version: 2, nextRunAt: '2026-11-03T22:20:00.000Z' });
    const snapshot = store.snapshot();
    expect(snapshot.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(snapshot.executions.map((e) => [e.routineVersion, e.status, e.cancelReason])).toEqual([[1, 'cancelled', 'routine_changed'], [2, 'planned', null]]);
    expect(await failure(service.update(actor, id, { commandRef: 'cmd-5', seenVersion: 2 }))).toBe('invalid');
  });

  it('turns a routine off and on, dropping and replanning runs', async () => {
    const id = ((await service.create(actor, commute('cmd-1'))).body as { id: string }).id;
    const off = await service.toggle(actor, id, { commandRef: 'cmd-2', seenVersion: 1, active: false });
    expect(off.body).toMatchObject({ status: 'inactive', nextRunAt: null });
    expect(store.snapshot().executions.map((e) => e.status)).toEqual(['cancelled']);
    expect(await failure(service.skipNext(actor, id, { commandRef: 'cmd-3' }))).toBe('state_conflict');
    const on = await service.toggle(actor, id, { commandRef: 'cmd-4', seenVersion: 1, active: true });
    expect(on.body).toMatchObject({ status: 'active', nextRunAt: '2026-11-03T22:30:00.000Z' });
    expect(store.snapshot().executions.map((e) => e.status)).toEqual(['cancelled', 'planned']);
  });

  it('skips the next run once and plans the following one', async () => {
    const id = ((await service.create(actor, commute('cmd-1'))).body as { id: string }).id;
    const skipped = await service.skipNext(actor, id, { commandRef: 'cmd-2' });
    expect(skipped.body).toMatchObject({ version: 1, nextRunAt: '2026-11-04T22:30:00.000Z' });
    const executions = store.snapshot().executions;
    expect(executions.map((e) => [e.status, e.cancelReason])).toEqual([['cancelled', 'user_skip'], ['planned', null]]);
    expect(store.snapshot().events.at(-2)).toMatchObject({ toStatus: 'cancelled', source: 'user', commandRef: 'cmd-2' });
  });

  it('marks deletion, hides the routine and keeps the history', async () => {
    const id = ((await service.create(actor, commute('cmd-1'))).body as { id: string }).id;
    const removed = await service.remove(actor, id, { commandRef: 'cmd-2', seenVersion: 1 });
    expect(removed.body).toMatchObject({ id, status: 'deleted', deletedAt: nowIso });
    expect(await service.list(actor)).toEqual([]);
    expect(await failure(service.get(actor, id))).toBe('not_found');
    expect(await failure(service.toggle(actor, id, { commandRef: 'cmd-3', seenVersion: 1, active: true }))).toBe('not_found');
    const snapshot = store.snapshot();
    expect(snapshot.routines[0]).toMatchObject({ status: 'deleted' });
    expect(snapshot.executions.map((e) => e.cancelReason)).toEqual(['routine_deleted']);
  });

  it('scopes everything to the authenticated subject', async () => {
    const id = ((await service.create(actor, commute('cmd-1'))).body as { id: string }).id;
    const other: Actor = { ...actor, subjectRef: 'someone-else' };
    expect(await service.list(other)).toEqual([]);
    expect(await failure(service.get(other, id))).toBe('not_found');
    // 다른 사용자가 같은 command_ref를 써도 서로 영향이 없습니다.
    expect((await service.create(other, commute('cmd-1'))).status).toBe(201);
  });

  it('leaves requested runs alone on change and only asks for cancellation', async () => {
    const id = ((await service.create(actor, commute('cmd-1'))).body as { id: string }).id;
    await store.transaction(async (uow) => {
      const [planned] = await uow.listOpenExecutions([id]);
      await uow.updateExecution({ ...planned, status: 'requested', statusChangedAt: new Date(nowIso) }, {
        executionId: planned.id, fromStatus: 'planned', toStatus: 'requested', source: 'system', commandRef: null, reportRef: null,
        at: new Date(nowIso), receivedAt: new Date(nowIso), payload: null,
      });
    });
    await service.toggle(actor, id, { commandRef: 'cmd-2', seenVersion: 1, active: false });
    const snapshot = store.snapshot();
    expect(snapshot.executions.map((e) => e.status)).toEqual(['requested']);
    expect(snapshot.outbox.map((o) => o.eventType)).toEqual(['RoutineStateChanged', 'ExecutionCancelRequested', 'RoutineStateChanged']);
  });
});
