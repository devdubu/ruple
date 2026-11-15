import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../index';
import { DrizzleRoutineStore } from './drizzle-store';
import { RoutineService, type Actor } from './service';
import { runEvaluationCycle } from '../scheduler/evaluate';
import { ExecutionService } from '../executions/service';

// 실제 PostgreSQL에 대고 돌리는 시험. 로컬 격리 DB(pnpm db:up b)의 runtime 계정 URL을 환경변수로 받을 때만 실행합니다.
// URL은 출력하지 않습니다. 사용자별로 격리되므로 시험마다 새 subject_ref를 써서 남은 자료와 섞이지 않게 합니다.
const url = process.env.AUTOMATION_TEST_DATABASE_URL;

describe.skipIf(!url)('DrizzleRoutineStore against ruple_automation', () => {
  const database = createDatabase(url ?? 'postgres://unused/ruple_automation');
  const store = new DrizzleRoutineStore(database);
  const service = new RoutineService(store, { now: () => new Date('2026-11-03T09:00:00.000Z') });
  const actor: Actor = { subjectRef: `vitest-${randomUUID()}`, deviceRef: 'vitest-phone', vehicleRef: 'vitest-vehicle', dataMode: 'test' };
  const commute = (commandRef: string) => ({
    commandRef, kind: 'movement' as const, source: 'manual' as const, approvedFrom: 'phone' as const, action: { type: 'navigate' },
    target: { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2', category: 'OFFICE' },
    schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: 'Asia/Seoul' },
  });
  afterAll(() => store.close());

  it('round-trips create, replay, update, skip, toggle and delete through real tables', async () => {
    expect(await store.ready()).toBe(true);
    const created = await service.create(actor, commute('cmd-1'));
    const routine = created.body as { id: string; nextRunAt: string };
    expect(created.status).toBe(201);
    expect(routine.nextRunAt).toBe('2026-11-03T22:30:00.000Z');
    expect(await service.create(actor, commute('cmd-1'))).toEqual(created);

    const updated = await service.update(actor, routine.id, { commandRef: 'cmd-2', seenVersion: 1, schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:20', tz: 'Asia/Seoul' } });
    expect(updated.body).toMatchObject({ version: 2, nextRunAt: '2026-11-03T22:20:00.000Z' });

    const skipped = await service.skipNext(actor, routine.id, { commandRef: 'cmd-3' });
    expect(skipped.body).toMatchObject({ nextRunAt: '2026-11-04T22:20:00.000Z' });

    // 끄고 다시 켜면 끄면서 닫힌 회차(목요일 07:20)를 같은 예정 시각으로 다시 잡아야 합니다(부분 유니크 인덱스).
    // 건너뛴 수요일은 다시 잡지 않습니다(planning.ts: 사용자가 닫은 날은 쓴 회차).
    await service.toggle(actor, routine.id, { commandRef: 'cmd-4', seenVersion: 2, active: false });
    const on = await service.toggle(actor, routine.id, { commandRef: 'cmd-5', seenVersion: 2, active: true });
    expect(on.body).toMatchObject({ status: 'active', nextRunAt: '2026-11-04T22:20:00.000Z' });

    const list = await service.list(actor);
    expect(list).toHaveLength(1);
    const removed = await service.remove(actor, routine.id, { commandRef: 'cmd-6', seenVersion: 2 });
    expect(removed.body).toMatchObject({ status: 'deleted' });
    expect(await service.list(actor)).toEqual([]);

    // 이력은 남습니다: 실행 건 4개(취소 2·건너뜀 1·삭제 취소 1)와 전이 이력.
    const rows = await database.pool.query(
      'select status, cancel_reason from app.execution where subject_ref = $1', [actor.subjectRef]);
    expect(rows.rows.map((r) => r.status)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled']);
    expect(rows.rows.map((r) => r.cancel_reason).sort()).toEqual(['routine_changed', 'routine_changed', 'routine_deleted', 'user_skip']);
    const receipts = await database.pool.query('select count(*)::int as n from app.command_receipt where subject_ref = $1', [actor.subjectRef]);
    expect(receipts.rows[0].n).toBe(6);
  });

  it('runs an evaluation cycle against real tables using the subject test clock', async () => {
    const subject: Actor = { ...actor, subjectRef: `vitest-${randomUUID()}`, vehicleRef: `vitest-vehicle-${randomUUID()}` };
    const created = await service.create(subject, commute('cmd-1'));
    const routine = created.body as { id: string };
    await store.schedulerTransaction((uow) => uow.saveTestClock({ subjectRef: subject.subjectRef, mode: 'fixed', fixedAt: new Date('2026-11-03T22:20:00.000Z'), offsetS: null, updatedAt: new Date() }));
    const summary = await runEvaluationCycle(store, { now: () => new Date('2026-11-03T09:00:00.000Z') });
    expect(summary.routines).toBeGreaterThanOrEqual(1);
    const rows = await database.pool.query('select status, vehicle_action_ref from app.execution where routine_id = $1', [routine.id]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].status).toBe('requested');
    expect(rows.rows[0].vehicle_action_ref).toMatch(/^[0-9a-f-]{36}$/);
    const outbox = await database.pool.query("select event_type from app.outbox where aggregate_id = $1 and event_type = 'VehicleActionRequest'", [routine.id]);
    expect(outbox.rows).toHaveLength(0); // 사건의 aggregate는 실행 건입니다.
    const byExecution = await database.pool.query("select event_type from app.outbox where event_type = 'VehicleActionRequest' and payload->>'routineId' = $1", [routine.id]);
    expect(byExecution.rows).toHaveLength(1);
  });

  it('sends a guidance while a reminder for the same vehicle is still open', async () => {
    // 알림(장주기·정비)은 폰에 뜨는 것이라 차량을 붙잡지 않습니다. listActiveExecutionsForVehicle은 차량에 보낸 건(vehicle_action_ref)만 셉니다.
    // 판정 루프는 루틴을 만든 순서로 돌므로 알림 루틴을 1초 먼저 만들어, 알림이 먼저 열린 뒤 길안내를 판정하게 합니다.
    const subject: Actor = { ...actor, subjectRef: `vitest-${randomUUID()}`, vehicleRef: `vitest-vehicle-${randomUUID()}` };
    const reminder = (await service.create(subject, {
      ...commute('cmd-1'), action: { type: 'notify' }, schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:25', tz: 'Asia/Seoul' },
    })).body as { id: string };
    const later = new RoutineService(store, { now: () => new Date('2026-11-03T09:00:01.000Z') });
    const guidance = (await later.create(subject, commute('cmd-2'))).body as { id: string };
    await store.schedulerTransaction((uow) => uow.saveTestClock({ subjectRef: subject.subjectRef, mode: 'fixed', fixedAt: new Date('2026-11-03T22:30:00.000Z'), offsetS: null, updatedAt: new Date() }));
    await runEvaluationCycle(store, { now: () => new Date('2026-11-03T09:00:00.000Z') });
    const rows = await database.pool.query('select routine_id, status, vehicle_action_ref, presentation_ref from app.execution where subject_ref = $1', [subject.subjectRef]);
    const byRoutine = Object.fromEntries(rows.rows.map((row) => [row.routine_id, row]));
    expect(byRoutine[reminder.id]).toMatchObject({ status: 'requested', vehicle_action_ref: null });
    expect(byRoutine[reminder.id].presentation_ref).toMatch(/^[0-9a-f-]{36}$/);
    expect(byRoutine[guidance.id].status).toBe('requested');
    expect(byRoutine[guidance.id].vehicle_action_ref).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rolls the whole command back when a later step fails', async () => {
    const other: Actor = { ...actor, subjectRef: `vitest-${randomUUID()}` };
    await service.create(other, { ...commute('cmd-1'), source: 'proposal', proposalRef: 'proposal-x', proposalVersion: 1 });
    await expect(service.create(other, { ...commute('cmd-2'), source: 'proposal', proposalRef: 'proposal-x', proposalVersion: 1 })).rejects.toMatchObject({ code: 'state_conflict' });
    const receipts = await database.pool.query('select command_ref from app.command_receipt where subject_ref = $1', [other.subjectRef]);
    expect(receipts.rows.map((r) => r.command_ref)).toEqual(['cmd-1']);
  });
});

describe.skipIf(!url)('ExecutionService against ruple_automation', () => {
  const database = createDatabase(url ?? 'postgres://unused/ruple_automation');
  const store = new DrizzleRoutineStore(database);
  const clock = { now: () => new Date('2026-11-03T09:00:00.000Z') };
  const routines = new RoutineService(store, clock);
  const executions = new ExecutionService(store, clock);
  const actor: Actor = { subjectRef: `vitest-${randomUUID()}`, deviceRef: 'vitest-phone', vehicleRef: `vitest-vehicle-${randomUUID()}`, dataMode: 'test' };
  afterAll(() => store.close());

  it('lists today, refuses snooze on guidance, cancels an in-flight run with 202 and pages past runs through real tables', async () => {
    await routines.create(actor, {
      commandRef: 'cmd-1', kind: 'movement', source: 'manual', approvedFrom: 'phone', action: { type: 'navigate' },
      target: { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' },
      schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '18:30', tz: 'Asia/Seoul' },
    });
    const today = await executions.listToday(actor);
    expect(today.map((e) => [e.status, e.dueAt])).toEqual([['planned', '2026-11-03T09:30:00.000Z']]);
    const id = today[0].id;

    // 길안내 건은 "다음에"를 받지 않습니다(연기 간격 7일이 매일 도는 길안내를 일주일 멈추게 함). 화면에도 allowed.snooze가 false로 갑니다.
    expect(today[0].allowed.snooze).toBe(false);
    await expect(executions.snooze(actor, id, { commandRef: 'cmd-s1' })).rejects.toMatchObject({ code: 'state_conflict' });
    const due = await executions.confirmNow(actor, id, { commandRef: 'cmd-c1' });
    expect(due.body).toMatchObject({ status: 'due' });

    await runEvaluationCycle(store, clock);
    expect((await executions.get(actor, id)).status).toBe('requested');
    const cancel = await executions.cancel(actor, id, { commandRef: 'cmd-k1' });
    expect(cancel.status).toBe(202);
    const outbox = await database.pool.query('select event_type from app.outbox where aggregate_id = $1 order by created_at', [id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['VehicleActionRequest', 'ExecutionCancelRequested']);
    const detail = await executions.get(actor, id);
    expect(detail.timeline?.map((t) => t.status)).toEqual(['planned', 'due', 'requested']);

    // 어제 건을 끝난 상태로 넣고 지난 실행을 커서로 읽습니다.
    const routineId = detail.routineId;
    await store.transaction(async (uow) => {
      for (const [i, day] of ['2026-10-30', '2026-11-02'].entries()) {
        const dueAt = new Date(`${day}T18:30:00+09:00`);
        const execution = {
          id: randomUUID(), routineId, routineVersion: 1, dueAt, status: 'succeeded' as const, cancelReason: null, attempt: 0,
          snoozedUntil: null, snoozeCount: 0, expiresAt: null, vehicleActionRef: `va-${i}`, presentationRef: null, lastError: null, cancelRequestedAt: null, statusChangedAt: dueAt,
        };
        await uow.insertExecution(execution, { subjectRef: actor.subjectRef, vehicleRef: actor.vehicleRef, dataMode: 'test' },
          { executionId: execution.id, fromStatus: null, toStatus: 'succeeded', source: 'vehicle_report', commandRef: null, reportRef: null, at: dueAt, receivedAt: dueAt, payload: null });
      }
    });
    const first = await executions.listPast(actor, { limit: 1 });
    expect(first.items.map((e) => e.dueAt)).toEqual(['2026-11-02T09:30:00.000Z']);
    expect(first.items[0].timeline).toBeNull();
    const second = await executions.listPast(actor, { limit: 1, cursor: first.nextCursor! });
    expect(second.items.map((e) => e.dueAt)).toEqual(['2026-10-30T09:30:00.000Z']);
    expect(second.nextCursor).toBeNull();
  });

  it('claims unpublished outbox rows oldest first and records published and failed outcomes', async () => {
    const owner: Actor = { ...actor, subjectRef: `vitest-outbox-${randomUUID()}` };
    await routines.create(owner, {
      commandRef: 'cmd-outbox-1', kind: 'movement', source: 'manual', approvedFrom: 'phone', action: { type: 'navigate' },
      target: { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' },
      schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', tz: 'Asia/Seoul' },
    });
    const claimed = await store.transaction((uow) => uow.claimOutbox(50));
    const mine = claimed.filter((o) => (o.payload as { subjectRef?: string }).subjectRef === owner.subjectRef);
    expect(mine.map((o) => o.eventType)).toEqual(['RoutineStateChanged']);
    expect(mine[0]).toMatchObject({ attempts: 0, publishedAt: null, lastError: null });
    await store.transaction((uow) => uow.markOutboxFailed(mine[0].id, 'no answer'));
    const again = (await store.transaction((uow) => uow.claimOutbox(50))).find((o) => o.id === mine[0].id);
    expect(again).toMatchObject({ attempts: 1, lastError: 'no answer' });
    await store.transaction((uow) => uow.markOutboxPublished(mine[0].id, new Date('2026-11-03T09:01:00.000Z'), 'no consumer'));
    expect((await store.transaction((uow) => uow.claimOutbox(50))).some((o) => o.id === mine[0].id)).toBe(false);
  });
});
