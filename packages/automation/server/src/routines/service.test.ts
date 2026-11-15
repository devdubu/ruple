import { readFileSync } from 'node:fs';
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

  it('keeps a skipped day skipped when the routine is edited afterwards, but replans a day dropped by the edit itself', async () => {
    const id = ((await service.create(actor, commute('cmd-1'))).body as { id: string }).id;
    await service.skipNext(actor, id, { commandRef: 'cmd-2' }); // 수요일 07:30 건너뜀, 목요일 07:30 예정
    const edited = await service.update(actor, id, { commandRef: 'cmd-3', seenVersion: 1, schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:40', tz: KST } });
    // 시각을 바꿔도 사용자가 건너뛴 수요일은 다시 잡지 않습니다. 수정으로 닫힌 목요일 회차는 새 시각으로 다시 잡습니다.
    expect(edited.body).toMatchObject({ version: 2, nextRunAt: '2026-11-04T22:40:00.000Z' });
    expect(store.snapshot().executions.map((e) => [e.dueAt.toISOString(), e.status, e.cancelReason])).toEqual([
      ['2026-11-03T22:30:00.000Z', 'cancelled', 'user_skip'],
      ['2026-11-04T22:30:00.000Z', 'cancelled', 'routine_changed'],
      ['2026-11-04T22:40:00.000Z', 'planned', null],
    ]);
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

  it('closes a delivered reminder right away when its routine changes, is turned off or deleted', async () => {
    // 알림 건은 차량 동작이 없어 전달된 뒤에도 바로 취소합니다. 길안내 건(위 시험)만 차량 확인을 기다립니다.
    const carwash = (commandRef: string) => commute(commandRef, { name: '세차 알림', action: { type: 'notify', message: '세차한 지 3개월이 지났어요' } });
    const deliver = async (id: string) => store.transaction(async (uow) => {
      const [open] = await uow.listOpenExecutions([id]);
      await uow.updateExecution({ ...open, status: 'accepted', statusChangedAt: new Date(nowIso) }, {
        executionId: open.id, fromStatus: 'requested', toStatus: 'accepted', source: 'delivery_receipt', commandRef: null, reportRef: null,
        at: new Date(nowIso), receivedAt: new Date(nowIso), payload: null,
      });
    });
    const id = ((await service.create(actor, carwash('cmd-1'))).body as { id: string }).id;
    await deliver(id);
    await service.update(actor, id, { commandRef: 'cmd-2', seenVersion: 1, schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:20', tz: KST } });
    expect(store.snapshot().executions.map((e) => [e.status, e.cancelReason])).toEqual([['cancelled', 'routine_changed'], ['planned', null]]);
    await deliver(id);
    await service.toggle(actor, id, { commandRef: 'cmd-3', seenVersion: 2, active: false });
    expect(store.snapshot().executions.map((e) => e.status)).toEqual(['cancelled', 'cancelled']);
    await service.toggle(actor, id, { commandRef: 'cmd-4', seenVersion: 2, active: true });
    await deliver(id);
    await service.remove(actor, id, { commandRef: 'cmd-5', seenVersion: 2 });
    expect(store.snapshot().executions.map((e) => [e.status, e.cancelReason])).toEqual([['cancelled', 'routine_changed'], ['cancelled', 'routine_changed'], ['cancelled', 'routine_deleted']]);
    expect(store.snapshot().outbox.map((o) => o.eventType)).not.toContain('ExecutionCancelRequested');
  });

  describe('track A approvals', () => {
    const approval = () => JSON.parse(readFileSync(new URL('../../../../../contracts/drafts/automation-routines/examples.json', import.meta.url), 'utf8'))
      .valid.find((e: { name: string }) => e.name === 'approve-commute-request').value as Record<string, unknown>;
    const owner: Actor = { ...actor, subjectRef: 'synthetic-user-01' };

    it('registers the routine, answers with its id and version, and replays the same request', async () => {
      const result = await service.approve(owner, approval());
      expect(result.status).toBe(201);
      const body = result.body as { outcome: string; routineRef: string; routineVersion: number; routine: { name: string; nextRunAt: string; target: { placeId: string } } };
      expect(body).toMatchObject({ outcome: 'succeeded', routineVersion: 1, routine: { name: '합성 회사(42dot 판교)까지 길안내', nextRunAt: '2026-11-03T23:05:00.000Z' } });
      expect(body.routine.target.placeId).toBe('4a04cf72-c86c-5d9c-af7b-9f574659fead');
      const snapshot = store.snapshot();
      expect(snapshot.routines[0]).toMatchObject({ id: body.routineRef, subjectRef: 'synthetic-user-01', source: 'proposal', proposalRef: 'f2275c27-efda-5c8a-a960-d531fadf7a7f', proposalVersion: 1 });
      expect(snapshot.versions[0]).toMatchObject({ approvedFrom: null, userEdited: false, conditions: { condition: { kind: 'commute' } } });
      expect(snapshot.executions.map((e) => e.status)).toEqual(['planned']);

      const replay = await service.approve(owner, approval());
      expect(replay).toEqual(result);
      expect(store.snapshot().routines).toHaveLength(1);
    });

    it('applies a baseline update to an approved visit routine as a new version and replans the next run', async () => {
      const read = (name: string) => JSON.parse(readFileSync(new URL('../../../../../contracts/drafts/automation-routines/examples.json', import.meta.url), 'utf8'))
        .valid.find((e: { name: string }) => e.name === name).value as Record<string, unknown>;
      const carwashOwner: Actor = { ...actor, subjectRef: 'synthetic-user-02' };
      nowIso = '2026-11-02T00:00:00.000Z'; // 승인 요청 시각. 트랙 A가 보낸 날짜(다음 날 09:00 KST)는 아직 미래
      const approved = (await service.approve(carwashOwner, read('approve-accumulation-request'))).body as { routineRef: string; routine: { nextRunAt: string } };
      expect(approved.routine.nextRunAt).toBe('2026-11-03T00:00:00.000Z');
      const event = { ...read('baseline-visit-event'), routineRef: approved.routineRef };
      nowIso = '2026-11-14T15:00:00.000Z';
      // 알림이 이미 폰·차량에 전달된 뒤 트랙 A가 방문을 감지한 경우. 전달된 알림은 차량 확인 없이 바로 닫혀야 합니다.
      await store.transaction(async (uow) => {
        const [open] = await uow.listOpenExecutions([approved.routineRef]);
        await uow.updateExecution({ ...open, status: 'accepted', statusChangedAt: new Date(nowIso) }, {
          executionId: open.id, fromStatus: 'requested', toStatus: 'accepted', source: 'delivery_receipt', commandRef: null, reportRef: null,
          at: new Date(nowIso), receivedAt: new Date(nowIso), payload: null,
        });
      });
      const result = await service.applyBaseline(carwashOwner, event);
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ outcome: 'applied', routineRef: approved.routineRef, routineVersion: 2, routine: { version: 2, nextRunAt: '2026-12-19T02:00:00.000Z', schedule: { type: 'once', at: '2026-12-19T02:00:00.000Z' } } });
      const snapshot = store.snapshot();
      expect(snapshot.versions.map((v) => [v.version, v.changeNote])).toEqual([[1, null], [2, 'baseline_updated']]);
      expect(snapshot.versions[1].conditions).toMatchObject({ condition: { kind: 'accumulation' }, baseline: { item: 'visit' } });
      expect(snapshot.executions.map((e) => [e.status, e.cancelReason])).toEqual([['cancelled', 'routine_changed'], ['planned', null]]);
      expect(snapshot.outbox.map((o) => o.eventType)).not.toContain('ExecutionCancelRequested');
      expect(await service.applyBaseline(carwashOwner, event)).toEqual(result);
      expect(await failure(service.applyBaseline(carwashOwner, { ...event, commandRef: 'baseline:11111111-2222-4333-8444-555555555555:11111111-2222-4333-8444-555555555556', routineVersion: '3' }))).toBe('state_conflict');
      expect(await failure(service.applyBaseline(actor, event))).toBe('invalid');
      expect(await failure(service.applyBaseline(carwashOwner, { ...event, commandRef: 'baseline:unknown-routine', routineRef: '00000000-0000-4000-8000-000000000000' }))).toBe('not_found');
    });

    it('tells track A what the user does to an approved routine, and nothing about routines registered by hand', async () => {
      const id = ((await service.approve(owner, approval())).body as { routineRef: string }).routineRef;
      await service.toggle(owner, id, { commandRef: 'cmd-off', seenVersion: 1, active: false });
      await service.toggle(owner, id, { commandRef: 'cmd-on', seenVersion: 1, active: true });
      await service.skipNext(owner, id, { commandRef: 'cmd-skip' });
      await service.remove(owner, id, { commandRef: 'cmd-del', seenVersion: 1 });
      const reactions = store.snapshot().outbox.filter((o) => o.eventType === 'RoutineReaction').map((o) => o.payload);
      expect(reactions.map((r) => r.reaction)).toEqual(['routine_disabled', 'routine_enabled', 'execution_skipped', 'routine_deleted']);
      expect(reactions[0]).toEqual({ routineId: id, routineVersion: 1, subjectRef: 'synthetic-user-01', reaction: 'routine_disabled', occurredAt: nowIso });

      const manual = ((await service.create(actor, commute('cmd-1'))).body as { id: string }).id;
      await service.skipNext(actor, manual, { commandRef: 'cmd-2' });
      await service.remove(actor, manual, { commandRef: 'cmd-3', seenVersion: 1 });
      expect(store.snapshot().outbox.filter((o) => o.eventType === 'RoutineReaction')).toHaveLength(4);
    });

    it('rejects a second approval of the same proposal under another command key and keeps the user scope', async () => {
      await service.approve(owner, approval());
      const again = { ...approval(), commandRef: 'approval:11111111-2222-4333-8444-555555555555' };
      expect(await failure(service.approve(owner, again))).toBe('state_conflict');
      expect(await failure(service.approve(actor, approval()))).toBe('invalid'); // userId가 호출 신원과 다름
      expect(await failure(service.approve({ ...owner, dataMode: 'real' }, approval()))).toBe('invalid');
      expect(await service.list(actor)).toEqual([]);
    });
  });
});
