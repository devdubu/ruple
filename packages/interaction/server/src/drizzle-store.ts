import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DatabaseResource } from '@ruple/platform-server';
import * as schema from './db/schema';
import type {
  DeliveryRecord, DeviceRecord, InteractionStore, InteractionUnitOfWork, PresentationRecord, StoredOutbox, VehicleActionRecord, VehicleReportRecord,
} from './types';

// ruple_interaction에 저장하는 구현. 한 transaction() 호출이 PostgreSQL 트랜잭션 하나입니다.

type Db = DatabaseResource<typeof schema>['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export class DrizzleInteractionStore implements InteractionStore {
  constructor(private readonly database: DatabaseResource<typeof schema>) {}
  transaction<T>(work: (uow: InteractionUnitOfWork) => Promise<T>): Promise<T> {
    return this.database.db.transaction((tx) => work(unitOfWork(tx)));
  }
  ready() { return this.database.ready(); }
  close() { return this.database.close(); }
}

function unitOfWork(tx: Tx): InteractionUnitOfWork {
  const a = schema.vehicleAction;
  return {
    async findVehicleAction(id) {
      const [row] = await tx.select().from(a).where(eq(a.id, id)).limit(1);
      return row ? toAction(row) : null;
    },
    async findVehicleActionByExecution(executionRef, attempt) {
      const [row] = await tx.select().from(a).where(and(eq(a.executionRef, executionRef), eq(a.attempt, attempt))).limit(1);
      return row ? toAction(row) : null;
    },
    async findLatestVehicleActionByExecution(executionRef) {
      const [row] = await tx.select().from(a).where(eq(a.executionRef, executionRef)).orderBy(desc(a.attempt)).limit(1);
      return row ? toAction(row) : null;
    },
    async insertVehicleAction(record) { await tx.insert(a).values(record); },
    async updateVehicleAction(record) {
      const { id, ...rest } = record;
      await tx.update(a).set(rest).where(eq(a.id, id));
    },
    async listVehicleActionsForVehicle(subjectRef, vehicleRef, statuses) {
      if (!statuses.length) return [];
      const rows = await tx.select().from(a).where(and(eq(a.subjectRef, subjectRef), eq(a.vehicleRef, vehicleRef), inArray(a.status, [...statuses]))).orderBy(asc(a.requestedAt));
      return rows.map(toAction);
    },
    async findVehicleReport(id) {
      const [row] = await tx.select().from(schema.vehicleActionReport).where(eq(schema.vehicleActionReport.id, id)).limit(1);
      return row ? toReport(row) : null;
    },
    async insertVehicleReport(record) { await tx.insert(schema.vehicleActionReport).values(record); },
    async findPresentation(requester, requestRef) {
      const p = schema.presentationRequest;
      const [row] = await tx.select().from(p).where(and(eq(p.requester, requester), eq(p.requestRef, requestRef))).limit(1);
      return row ? toPresentation(row) : null;
    },
    async insertPresentation(record) { await tx.insert(schema.presentationRequest).values(record); },
    async updatePresentation(record) {
      const { id, ...rest } = record;
      await tx.update(schema.presentationRequest).set(rest).where(eq(schema.presentationRequest.id, id));
    },
    async listPresentationsForSubject(subjectRef, statuses) {
      if (!statuses.length) return [];
      const p = schema.presentationRequest;
      const rows = await tx.select().from(p).where(and(eq(p.subjectRef, subjectRef), inArray(p.status, [...statuses]))).orderBy(asc(p.receivedAt));
      return rows.map(toPresentation);
    },
    async findDevice(subjectRef, deviceRef) {
      const d = schema.device;
      const [row] = await tx.select().from(d).where(and(eq(d.subjectRef, subjectRef), eq(d.deviceRef, deviceRef))).limit(1);
      return row ? toDevice(row) : null;
    },
    async insertDevice(record) { await tx.insert(schema.device).values(record); },
    async updateDevice(record) {
      const { id, ...rest } = record;
      await tx.update(schema.device).set(rest).where(eq(schema.device.id, id));
    },
    async listDeliveries(presentationRequestId) {
      const rows = await tx.select().from(schema.delivery).where(eq(schema.delivery.presentationRequestId, presentationRequestId));
      return rows.map(toDelivery);
    },
    async insertDelivery(record) { await tx.insert(schema.delivery).values(record); },
    async appendOutbox(record) { await tx.insert(schema.outbox).values({ id: randomUUID(), ...record }); },
    async claimOutbox(limit) {
      const rows = await tx.select().from(schema.outbox).where(isNull(schema.outbox.publishedAt)).orderBy(asc(schema.outbox.createdAt)).limit(limit).for('update', { skipLocked: true });
      return rows.map((row) => ({
        id: row.id, aggregateKind: row.aggregateKind as StoredOutbox['aggregateKind'], aggregateId: row.aggregateId, eventType: row.eventType,
        payload: row.payload as Record<string, unknown>, createdAt: row.createdAt, attempts: row.attempts, publishedAt: row.publishedAt, lastError: row.lastError,
      }));
    },
    async markOutboxPublished(id, at, note = null) {
      await tx.update(schema.outbox).set({ publishedAt: at, lastError: note }).where(eq(schema.outbox.id, id));
    },
    async markOutboxFailed(id, error) {
      await tx.update(schema.outbox).set({ attempts: sql`${schema.outbox.attempts} + 1`, lastError: error }).where(eq(schema.outbox.id, id));
    },
  };
}

function toAction(row: typeof schema.vehicleAction.$inferSelect): VehicleActionRecord {
  return {
    id: row.id, subjectRef: row.subjectRef, vehicleRef: row.vehicleRef, deviceRef: row.deviceRef, dataMode: row.dataMode as VehicleActionRecord['dataMode'],
    executionRef: row.executionRef, routineRef: row.routineRef, routineVersion: row.routineVersion, action: row.action as VehicleActionRecord['action'],
    attempt: row.attempt, userConfirmationRef: row.userConfirmationRef, status: row.status as VehicleActionRecord['status'],
    requestedAt: row.requestedAt, sentAt: row.sentAt, expiresAt: row.expiresAt, lastReportAt: row.lastReportAt, cancelRequestedAt: row.cancelRequestedAt,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}
function toReport(row: typeof schema.vehicleActionReport.$inferSelect): VehicleReportRecord {
  return {
    id: row.id, vehicleActionId: row.vehicleActionId, status: row.status as VehicleReportRecord['status'], sdkEvent: row.sdkEvent, errorDetail: row.errorDetail,
    observedRange: (row.observedRange as Record<string, unknown> | null) ?? null, reportedAt: row.reportedAt, receivedAt: row.receivedAt, forwardedAt: row.forwardedAt,
  };
}
function toPresentation(row: typeof schema.presentationRequest.$inferSelect): PresentationRecord {
  return {
    id: row.id, subjectRef: row.subjectRef, dataMode: row.dataMode as PresentationRecord['dataMode'], requestRef: row.requestRef,
    requester: row.requester as PresentationRecord['requester'], kind: row.kind as PresentationRecord['kind'], refs: row.refs as Record<string, unknown>,
    content: row.content as Record<string, unknown>, targetPolicy: row.targetPolicy as PresentationRecord['targetPolicy'], expiresAt: row.expiresAt,
    status: row.status as PresentationRecord['status'], receivedAt: row.receivedAt,
  };
}
function toDevice(row: typeof schema.device.$inferSelect): DeviceRecord {
  return {
    id: row.id, subjectRef: row.subjectRef, vehicleRef: row.vehicleRef, dataMode: row.dataMode as DeviceRecord['dataMode'], deviceRef: row.deviceRef,
    kind: row.kind as DeviceRecord['kind'], lastSeenAt: row.lastSeenAt, registeredAt: row.registeredAt, removedAt: row.removedAt,
  };
}
function toDelivery(row: typeof schema.delivery.$inferSelect): DeliveryRecord {
  return {
    id: row.id, presentationRequestId: row.presentationRequestId, deviceId: row.deviceId, channel: row.channel as DeliveryRecord['channel'],
    status: row.status as DeliveryRecord['status'], at: row.at, detail: row.detail, receiptForwardedAt: row.receiptForwardedAt,
  };
}
