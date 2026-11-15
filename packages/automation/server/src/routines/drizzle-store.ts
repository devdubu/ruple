import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { DatabaseResource } from '@ruple/platform-server';
import * as schema from '../db/schema';
import type { ExecutionEvent, ExecutionState } from '../domain/execution';
import type { Schedule } from '../domain/schedule';
import {
  OPEN_EXECUTION_STATUSES, type RoutineAction, type RoutineRecord, type RoutineStore, type RoutineTarget, type RoutineUnitOfWork,
  type RoutineVersionRecord, type SchedulerUnitOfWork, type StoredExecution, type StoredOutbox, type StoredReceipt,
} from './types';

// ruple_automation에 저장하는 구현. 한 transaction() 호출이 PostgreSQL 트랜잭션 하나입니다.

type Db = DatabaseResource<typeof schema>['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export class DrizzleRoutineStore implements RoutineStore {
  constructor(private readonly database: DatabaseResource<typeof schema>) {}

  transaction<T>(work: (uow: RoutineUnitOfWork) => Promise<T>): Promise<T> {
    return this.database.db.transaction((tx) => work(unitOfWork(tx)));
  }

  schedulerTransaction<T>(work: (uow: SchedulerUnitOfWork) => Promise<T>): Promise<T> {
    return this.database.db.transaction((tx) => work(unitOfWork(tx)));
  }

  ready() { return this.database.ready(); }
  close() { return this.database.close(); }
}

function unitOfWork(tx: Tx): SchedulerUnitOfWork {
  return {
    async findReceipt(subjectRef, commandRef) {
      const [row] = await tx.select().from(schema.commandReceipt)
        .where(and(eq(schema.commandReceipt.subjectRef, subjectRef), eq(schema.commandReceipt.commandRef, commandRef))).limit(1);
      if (!row) return null;
      return {
        subjectRef: row.subjectRef, deviceRef: row.deviceRef, commandRef: row.commandRef, requestDigest: row.requestDigest,
        kind: row.kind as StoredReceipt['kind'], targetRef: row.targetRef, seenVersion: row.seenVersion,
        result: row.result as StoredReceipt['result'], receivedAt: row.receivedAt,
      };
    },
    async saveReceipt(receipt) {
      await tx.insert(schema.commandReceipt).values({ id: randomUUID(), ...receipt });
    },
    async listRoutines(subjectRef) {
      const rows = await tx.select().from(schema.routine)
        .where(and(eq(schema.routine.subjectRef, subjectRef), ne(schema.routine.status, 'deleted')))
        .orderBy(schema.routine.createdAt);
      return rows.map(toRoutine);
    },
    async findRoutine(subjectRef, routineId) {
      const [row] = await tx.select().from(schema.routine)
        .where(and(eq(schema.routine.subjectRef, subjectRef), eq(schema.routine.id, routineId))).limit(1);
      return row ? toRoutine(row) : null;
    },
    async findRoutineByProposal(subjectRef, proposalRef) {
      const [row] = await tx.select().from(schema.routine)
        .where(and(eq(schema.routine.subjectRef, subjectRef), eq(schema.routine.proposalRef, proposalRef))).limit(1);
      return row ? toRoutine(row) : null;
    },
    async findVersion(routineId, version) {
      const [row] = await tx.select().from(schema.routineVersion)
        .where(and(eq(schema.routineVersion.routineId, routineId), eq(schema.routineVersion.version, version))).limit(1);
      return row ? toVersion(row) : null;
    },
    async insertRoutine(routine, version) {
      await tx.insert(schema.routine).values(routine);
      await tx.insert(schema.routineVersion).values(version);
    },
    async updateRoutine(routine) {
      const { id, ...rest } = routine;
      await tx.update(schema.routine).set(rest).where(eq(schema.routine.id, id));
    },
    async insertVersion(version) {
      await tx.insert(schema.routineVersion).values(version);
    },
    async listOpenExecutions(routineIds) {
      if (!routineIds.length) return [];
      const rows = await tx.select().from(schema.execution)
        .where(and(inArray(schema.execution.routineId, routineIds), inArray(schema.execution.status, [...OPEN_EXECUTION_STATUSES])))
        .orderBy(schema.execution.dueAt);
      return rows.map(toExecution);
    },
    async insertExecution(execution, owner, event) {
      const { statusChangedAt, ...columns } = execution;
      await tx.insert(schema.execution).values({ ...columns, ...owner, createdAt: statusChangedAt, updatedAt: statusChangedAt });
      await tx.insert(schema.executionEvent).values({ id: randomUUID(), ...event });
    },
    async updateExecution(execution, event) {
      const { id, statusChangedAt, ...columns } = execution;
      await tx.update(schema.execution).set({ ...columns, updatedAt: statusChangedAt }).where(eq(schema.execution.id, id));
      await tx.insert(schema.executionEvent).values({ id: randomUUID(), ...event });
    },
    async markCancelRequested(executionId, at) {
      // updated_at은 statusChangedAt으로 읽히므로 여기서는 바꾸지 않습니다.
      await tx.update(schema.execution).set({ cancelRequestedAt: at }).where(eq(schema.execution.id, executionId));
    },
    async findExecution(subjectRef, executionId) {
      const [row] = await tx.select().from(schema.execution)
        .where(and(eq(schema.execution.subjectRef, subjectRef), eq(schema.execution.id, executionId))).limit(1);
      return row ? toStoredExecution(row) : null;
    },
    async listExecutionsForSubject(subjectRef, query) {
      const e = schema.execution;
      const order = query.order === 'asc' ? asc : desc;
      const rows = await tx.select().from(e)
        .where(and(
          eq(e.subjectRef, subjectRef),
          query.dueFrom ? gte(e.dueAt, query.dueFrom) : undefined,
          query.dueTo ? lt(e.dueAt, query.dueTo) : undefined,
          query.statuses ? inArray(e.status, [...query.statuses]) : undefined,
          query.before ? or(lt(e.dueAt, query.before.dueAt), and(eq(e.dueAt, query.before.dueAt), sql`${e.id} < ${query.before.id}::uuid`)) : undefined,
        ))
        .orderBy(order(e.dueAt), order(e.id))
        .limit(query.limit ?? 1000);
      return rows.map(toStoredExecution);
    },
    async listExecutionEvents(executionIds) {
      if (!executionIds.length) return [];
      const rows = await tx.select().from(schema.executionEvent)
        .where(inArray(schema.executionEvent.executionId, executionIds))
        .orderBy(asc(schema.executionEvent.at), asc(schema.executionEvent.receivedAt));
      return rows.map((row) => ({
        executionId: row.executionId, fromStatus: row.fromStatus as ExecutionEvent['fromStatus'], toStatus: row.toStatus as ExecutionEvent['toStatus'],
        source: row.source as ExecutionEvent['source'], commandRef: row.commandRef, reportRef: row.reportRef,
        at: row.at, receivedAt: row.receivedAt, payload: (row.payload as Record<string, unknown> | null) ?? null,
      }));
    },
    async appendOutbox(record) {
      await tx.insert(schema.outbox).values({ id: randomUUID(), ...record });
    },
    async claimOutbox(limit) {
      const rows = await tx.select().from(schema.outbox).where(isNull(schema.outbox.publishedAt))
        .orderBy(asc(schema.outbox.createdAt)).limit(limit).for('update', { skipLocked: true });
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
    async listActiveRoutines() {
      const rows = await tx.select({ routine: schema.routine, version: schema.routineVersion }).from(schema.routine)
        .innerJoin(schema.routineVersion, and(eq(schema.routineVersion.routineId, schema.routine.id), eq(schema.routineVersion.version, schema.routine.currentVersion)))
        .where(eq(schema.routine.status, 'active')).orderBy(schema.routine.createdAt);
      return rows.map((row) => ({ routine: toRoutine(row.routine), version: toVersion(row.version) }));
    },
    async listActiveExecutionsForVehicle(vehicleRef) {
      const rows = await tx.select().from(schema.execution)
        .where(and(eq(schema.execution.vehicleRef, vehicleRef), inArray(schema.execution.status, ['requested', 'accepted', 'in_progress']),
          isNotNull(schema.execution.vehicleActionRef)));
      return rows.map(toExecution);
    },
    async findPolicy(subjectRef, routineId) {
      const rows = await tx.select().from(schema.notificationPolicy).where(eq(schema.notificationPolicy.subjectRef, subjectRef));
      const row = rows.find((r) => r.routineId === routineId) ?? rows.find((r) => r.routineId === null);
      if (!row) return null;
      return {
        subjectRef: row.subjectRef, routineId: row.routineId, leadTimeS: row.leadTimeS, snoozeS: row.snoozeS, maxSnoozes: row.maxSnoozes,
        repeatIntervalS: row.repeatIntervalS, maxRepeats: row.maxRepeats, quietHours: row.quietHours ?? null,
      };
    },
    async getTestClock(subjectRef) {
      const [row] = await tx.select().from(schema.testClock).where(eq(schema.testClock.subjectRef, subjectRef)).limit(1);
      return row ? { subjectRef: row.subjectRef, mode: row.mode as 'fixed' | 'offset', fixedAt: row.fixedAt, offsetS: row.offsetS, updatedAt: row.updatedAt } : null;
    },
    async saveTestClock(record) {
      await tx.insert(schema.testClock).values(record).onConflictDoUpdate({ target: schema.testClock.subjectRef, set: { mode: record.mode, fixedAt: record.fixedAt, offsetS: record.offsetS, updatedAt: record.updatedAt } });
    },
  };
}

function toRoutine(row: typeof schema.routine.$inferSelect): RoutineRecord {
  return {
    id: row.id, subjectRef: row.subjectRef, vehicleRef: row.vehicleRef, dataMode: row.dataMode as RoutineRecord['dataMode'],
    name: row.name, kind: row.kind as RoutineRecord['kind'], currentVersion: row.currentVersion,
    status: row.status as RoutineRecord['status'], source: row.source as RoutineRecord['source'],
    proposalRef: row.proposalRef, proposalVersion: row.proposalVersion, deletedAt: row.deletedAt,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}

function toVersion(row: typeof schema.routineVersion.$inferSelect): RoutineVersionRecord {
  return {
    routineId: row.routineId, version: row.version, target: row.target as RoutineTarget, schedule: row.schedule as Schedule,
    conditions: row.conditions ?? null, action: row.action as RoutineAction, approvedAt: row.approvedAt,
    approvedFrom: row.approvedFrom as RoutineVersionRecord['approvedFrom'], userEdited: row.userEdited,
    changeNote: row.changeNote, commandRef: row.commandRef,
  };
}

function toExecution(row: typeof schema.execution.$inferSelect): ExecutionState {
  return {
    id: row.id, routineId: row.routineId, routineVersion: row.routineVersion, dueAt: row.dueAt,
    status: row.status as ExecutionState['status'], cancelReason: row.cancelReason as ExecutionState['cancelReason'],
    attempt: row.attempt, snoozedUntil: row.snoozedUntil, snoozeCount: row.snoozeCount, expiresAt: row.expiresAt,
    vehicleActionRef: row.vehicleActionRef, presentationRef: row.presentationRef, lastError: row.lastError,
    cancelRequestedAt: row.cancelRequestedAt, statusChangedAt: row.updatedAt,
  };
}

function toStoredExecution(row: typeof schema.execution.$inferSelect): StoredExecution {
  return { ...toExecution(row), subjectRef: row.subjectRef, vehicleRef: row.vehicleRef, dataMode: row.dataMode as StoredExecution['dataMode'] };
}

export type { ExecutionEvent };
