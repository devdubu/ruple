import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from './index';
import { DrizzleInteractionStore } from './drizzle-store';
import { InteractionService, type Actor } from './service';

// 실제 PostgreSQL에 대고 돌리는 시험. 로컬 격리 DB(pnpm db:up b)의 runtime 계정 URL을 환경변수로 받을 때만 실행합니다. URL은 출력하지 않습니다.
const url = process.env.INTERACTION_TEST_DATABASE_URL;

describe.skipIf(!url)('DrizzleInteractionStore against ruple_interaction', () => {
  const database = createDatabase(url ?? 'postgres://unused/ruple_interaction');
  const store = new DrizzleInteractionStore(database);
  const service = new InteractionService(store, { now: () => new Date('2026-11-03T22:25:01.000Z') });
  const subjectRef = `vitest-${randomUUID()}`;
  const car: Actor = { subjectRef, deviceRef: 'vitest-car', vehicleRef: `vitest-vehicle-${randomUUID()}`, dataMode: 'test' };
  const executionId = randomUUID();
  const actionRef = randomUUID();
  const target = { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2' };
  afterAll(() => store.close());

  it('round-trips request, hand-over, reports, reminder delivery and outbox through real tables', async () => {
    expect(await store.ready()).toBe(true);
    const request = {
      eventId: randomUUID(), eventType: 'VehicleActionRequest', occurredAt: '2026-11-03T22:25:00.000Z', executionId, routineId: randomUUID(), routineVersion: 1,
      subjectRef, vehicleRef: car.vehicleRef, dataMode: 'test', attempt: 0, dueAt: '2026-11-03T22:30:00.000Z', expiresAt: '2026-11-04T01:30:00.000Z',
      target, routineName: '회사까지 길안내', vehicleActionRef: actionRef, action: { type: 'navigate', target },
    };
    expect((await service.receiveVehicleAction(request)).status).toBe(201);
    expect((await service.receiveVehicleAction(request)).status).toBe(200);
    const [sent] = await service.listVehicleActions(car);
    expect(sent).toMatchObject({ id: actionRef, status: 'sent' });
    const reportRef = randomUUID();
    expect((await service.reportVehicleAction(car, actionRef, { reportRef, status: 'accepted', reportedAt: '2026-11-03T22:25:03.000Z' })).status).toBe(201);
    expect((await service.reportVehicleAction(car, actionRef, { reportRef, status: 'accepted' })).status).toBe(200);
    await expect(service.reportVehicleAction(car, actionRef, { reportRef: randomUUID(), status: 'succeeded' })).rejects.toMatchObject({ code: 'state_conflict' });

    const presentationRef = randomUUID();
    const reminder = {
      eventId: randomUUID(), eventType: 'PresentationRequest', occurredAt: '2026-11-03T22:20:00.000Z', executionId: randomUUID(), routineId: randomUUID(), routineVersion: 1,
      subjectRef, vehicleRef: null, dataMode: 'test', attempt: 0, dueAt: '2026-11-03T22:30:00.000Z', expiresAt: null, target, routineName: '세차 알림',
      presentationRef, kind: 'reminder', message: '세차한 지 3개월이 지났어요', targetPolicy: 'any',
    };
    expect((await service.receivePresentation(reminder)).status).toBe(201);
    const [shown] = await service.listPresentations(car, 'car');
    expect(shown).toMatchObject({ status: 'delivered', message: '세차한 지 3개월이 지났어요' });
    expect(await service.listPresentations(car, 'car')).toHaveLength(1);

    const claimed = await store.transaction((uow) => uow.claimOutbox(100));
    const mine = claimed.filter((o) => o.payload.subjectRef === subjectRef);
    expect(mine.map((o) => [o.eventType, o.payload.status])).toEqual([['VehicleActionReport', 'accepted'], ['DeliveryReceipt', 'delivered']]);
    for (const row of mine) await store.transaction((uow) => uow.markOutboxPublished(row.id, new Date(), null));
    expect((await store.transaction((uow) => uow.claimOutbox(100))).some((o) => o.payload.subjectRef === subjectRef)).toBe(false);
  });
});
