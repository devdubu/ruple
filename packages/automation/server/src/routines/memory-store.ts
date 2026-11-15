import { randomUUID } from 'node:crypto';
import type { ExecutionEvent, ExecutionState } from '../domain/execution';
import {
  OPEN_EXECUTION_STATUSES, type ExecutionOwner, type RoutineRecord, type RoutineStore, type RoutineUnitOfWork,
  type RoutineVersionRecord, type SchedulerUnitOfWork, type StoredOutbox, type StoredPolicy, type StoredReceipt, type TestClockRecord,
} from './types';

// DB 없이 돌리는 저장소. 시험과 DB 없는 로컬 부팅에만 씁니다. 운영에서는 쓰지 않습니다.
// 트랜잭션은 한 번에 하나씩 실행하고, 실패하면 시작 시점 상태로 되돌립니다.

interface State {
  routines: Map<string, RoutineRecord>;
  versions: Map<string, RoutineVersionRecord>;
  executions: Map<string, ExecutionState & ExecutionOwner>;
  events: ExecutionEvent[];
  receipts: Map<string, StoredReceipt>;
  outbox: StoredOutbox[];
  policies: StoredPolicy[];
  testClocks: Map<string, TestClockRecord>;
}

const clone = <T>(value: T): T => structuredClone(value);
const isOpen = (status: string) => (OPEN_EXECUTION_STATUSES as readonly string[]).includes(status);
function withoutOwner(row: ExecutionState & ExecutionOwner): ExecutionState {
  const { subjectRef, vehicleRef, dataMode, ...execution } = row;
  void subjectRef; void vehicleRef; void dataMode;
  return execution;
}

export class MemoryRoutineStore implements RoutineStore {
  private state: State = { routines: new Map(), versions: new Map(), executions: new Map(), events: [], receipts: new Map(), outbox: [], policies: [], testClocks: new Map() };
  private queue: Promise<unknown> = Promise.resolve();

  /** 시험에서 저장된 내용을 들여다볼 때 씁니다. */
  snapshot() {
    return {
      routines: [...this.state.routines.values()].map(clone),
      versions: [...this.state.versions.values()].map(clone),
      executions: [...this.state.executions.values()].map(clone),
      events: this.state.events.map(clone),
      receipts: [...this.state.receipts.values()].map(clone),
      outbox: this.state.outbox.map(clone),
    };
  }

  transaction<T>(work: (uow: RoutineUnitOfWork) => Promise<T>): Promise<T> {
    return this.schedulerTransaction(work);
  }

  schedulerTransaction<T>(work: (uow: SchedulerUnitOfWork) => Promise<T>): Promise<T> {
    const run = async () => {
      const before = clone(this.state);
      try {
        return await work(this.unitOfWork());
      } catch (error) {
        this.state = before;
        throw error;
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async ready() { return true; }
  async close() { /* 메모리 저장소는 닫을 자원이 없습니다. */ }

  private unitOfWork(): SchedulerUnitOfWork {
    const s = this.state;
    const ACTIVE = ['requested', 'accepted', 'in_progress'];
    const versionKey = (routineId: string, version: number) => `${routineId}#${version}`;
    const receiptKey = (subjectRef: string, commandRef: string) => `${subjectRef}#${commandRef}`;
    return {
      async findReceipt(subjectRef, commandRef) { return clone(s.receipts.get(receiptKey(subjectRef, commandRef)) ?? null); },
      async saveReceipt(receipt) { s.receipts.set(receiptKey(receipt.subjectRef, receipt.commandRef), clone(receipt)); },
      async listRoutines(subjectRef) {
        return [...s.routines.values()].filter((r) => r.subjectRef === subjectRef && r.status !== 'deleted')
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map(clone);
      },
      async findRoutine(subjectRef, routineId) {
        const routine = s.routines.get(routineId);
        return routine && routine.subjectRef === subjectRef ? clone(routine) : null;
      },
      async findRoutineByProposal(subjectRef, proposalRef) {
        return clone([...s.routines.values()].find((r) => r.subjectRef === subjectRef && r.proposalRef === proposalRef) ?? null);
      },
      async findVersion(routineId, version) { return clone(s.versions.get(versionKey(routineId, version)) ?? null); },
      async insertRoutine(routine, version) {
        if (s.routines.has(routine.id)) throw new Error('duplicate routine id');
        const duplicateProposal = routine.proposalRef && [...s.routines.values()].some((r) => r.subjectRef === routine.subjectRef && r.proposalRef === routine.proposalRef);
        if (duplicateProposal) throw new Error('unique violation: routine_subject_proposal');
        s.routines.set(routine.id, clone(routine));
        s.versions.set(versionKey(version.routineId, version.version), clone(version));
      },
      async updateRoutine(routine) {
        if (!s.routines.has(routine.id)) throw new Error('routine not found');
        s.routines.set(routine.id, clone(routine));
      },
      async insertVersion(version) {
        const key = versionKey(version.routineId, version.version);
        if (s.versions.has(key)) throw new Error('duplicate routine version');
        s.versions.set(key, clone(version));
      },
      async listOpenExecutions(routineIds) {
        const ids = new Set(routineIds);
        return [...s.executions.values()]
          .filter((e) => ids.has(e.routineId) && isOpen(e.status))
          .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
          .map((e) => clone(withoutOwner(e)));
      },
      async insertExecution(execution, owner, event) {
        // DB의 부분 유니크 인덱스와 같은 규칙: 열린 실행 건만 비교합니다.
        const duplicate = [...s.executions.values()].some((e) => isOpen(e.status) && e.routineId === execution.routineId
          && e.routineVersion === execution.routineVersion && e.dueAt.getTime() === execution.dueAt.getTime());
        if (duplicate) throw new Error('unique violation: execution_open_routine_version_due');
        s.executions.set(execution.id, clone({ ...execution, ...owner }));
        s.events.push(clone(event));
      },
      async updateExecution(execution, event) {
        const existing = s.executions.get(execution.id);
        if (!existing) throw new Error('execution not found');
        s.executions.set(execution.id, clone({ ...existing, ...execution }));
        s.events.push(clone(event));
      },
      async markCancelRequested(executionId, at) {
        const existing = s.executions.get(executionId);
        if (!existing) throw new Error('execution not found');
        s.executions.set(executionId, clone({ ...existing, cancelRequestedAt: at }));
      },
      async findExecution(subjectRef, executionId) {
        const row = s.executions.get(executionId);
        return row && row.subjectRef === subjectRef ? clone(row) : null;
      },
      async listExecutionsForSubject(subjectRef, query) {
        const sign = query.order === 'asc' ? 1 : -1;
        const rows = [...s.executions.values()]
          .filter((e) => e.subjectRef === subjectRef)
          .filter((e) => !query.dueFrom || e.dueAt.getTime() >= query.dueFrom.getTime())
          .filter((e) => !query.dueTo || e.dueAt.getTime() < query.dueTo.getTime())
          .filter((e) => !query.statuses || query.statuses.includes(e.status))
          .filter((e) => !query.before || e.dueAt.getTime() < query.before.dueAt.getTime()
            || (e.dueAt.getTime() === query.before.dueAt.getTime() && e.id < query.before.id))
          .sort((a, b) => sign * (a.dueAt.getTime() - b.dueAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
        return (query.limit ? rows.slice(0, query.limit) : rows).map(clone);
      },
      async listExecutionEvents(executionIds) {
        const ids = new Set(executionIds);
        return s.events.filter((e) => ids.has(e.executionId))
          .sort((a, b) => a.at.getTime() - b.at.getTime() || a.receivedAt.getTime() - b.receivedAt.getTime()).map(clone);
      },
      async appendOutbox(record) { s.outbox.push(clone({ id: randomUUID(), attempts: 0, publishedAt: null, lastError: null, ...record })); },
      async claimOutbox(limit) {
        return s.outbox.filter((o) => o.publishedAt === null).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).slice(0, limit).map(clone);
      },
      async markOutboxPublished(id, at, note = null) {
        const row = s.outbox.find((o) => o.id === id);
        if (!row) throw new Error('outbox row not found');
        row.publishedAt = at; row.lastError = note;
      },
      async markOutboxFailed(id, error) {
        const row = s.outbox.find((o) => o.id === id);
        if (!row) throw new Error('outbox row not found');
        row.attempts += 1; row.lastError = error;
      },
      async listActiveRoutines() {
        return [...s.routines.values()].filter((r) => r.status === 'active')
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .flatMap((routine) => {
            const version = s.versions.get(versionKey(routine.id, routine.currentVersion));
            return version ? [{ routine: clone(routine), version: clone(version) }] : [];
          });
      },
      async listActiveExecutionsForVehicle(vehicleRef) {
        return [...s.executions.values()].filter((e) => e.vehicleRef === vehicleRef && ACTIVE.includes(e.status) && e.vehicleActionRef !== null)
          .map((e) => clone(withoutOwner(e)));
      },
      async findPolicy(subjectRef, routineId) {
        return clone(s.policies.find((p) => p.subjectRef === subjectRef && p.routineId === routineId)
          ?? s.policies.find((p) => p.subjectRef === subjectRef && p.routineId === null) ?? null);
      },
      async getTestClock(subjectRef) { return clone(s.testClocks.get(subjectRef) ?? null); },
      async saveTestClock(record) { s.testClocks.set(record.subjectRef, clone(record)); },
    };
  }
}
