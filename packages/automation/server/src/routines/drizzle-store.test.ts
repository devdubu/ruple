import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../index';
import { DrizzleRoutineStore } from './drizzle-store';
import { RoutineService, type Actor } from './service';
import { runEvaluationCycle } from '../scheduler/evaluate';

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

    // 끄고 다시 켜면 같은 예정 시각을 다시 잡아야 합니다(부분 유니크 인덱스).
    await service.toggle(actor, routine.id, { commandRef: 'cmd-4', seenVersion: 2, active: false });
    const on = await service.toggle(actor, routine.id, { commandRef: 'cmd-5', seenVersion: 2, active: true });
    expect(on.body).toMatchObject({ status: 'active', nextRunAt: '2026-11-03T22:20:00.000Z' });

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

  it('rolls the whole command back when a later step fails', async () => {
    const other: Actor = { ...actor, subjectRef: `vitest-${randomUUID()}` };
    await service.create(other, { ...commute('cmd-1'), source: 'proposal', proposalRef: 'proposal-x', proposalVersion: 1 });
    await expect(service.create(other, { ...commute('cmd-2'), source: 'proposal', proposalRef: 'proposal-x', proposalVersion: 1 })).rejects.toMatchObject({ code: 'state_conflict' });
    const receipts = await database.pool.query('select command_ref from app.command_receipt where subject_ref = $1', [other.subjectRef]);
    expect(receipts.rows.map((r) => r.command_ref)).toEqual(['cmd-1']);
  });
});
