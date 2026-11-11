import { randomUUID } from 'node:crypto';
import type {
  DeliveryRecord, DeviceRecord, InteractionStore, InteractionUnitOfWork, PresentationRecord, StoredOutbox, VehicleActionRecord, VehicleReportRecord,
} from './types';

// DB 없이 돌리는 저장소. 시험과 DB 없는 로컬 부팅에만 씁니다. 트랜잭션은 한 번에 하나씩, 실패하면 시작 시점으로 되돌립니다.

interface State {
  actions: Map<string, VehicleActionRecord>;
  reports: Map<string, VehicleReportRecord>;
  presentations: Map<string, PresentationRecord>;
  devices: Map<string, DeviceRecord>;
  deliveries: Map<string, DeliveryRecord>;
  outbox: StoredOutbox[];
}

const clone = <T>(value: T): T => structuredClone(value);

export class MemoryInteractionStore implements InteractionStore {
  private state: State = { actions: new Map(), reports: new Map(), presentations: new Map(), devices: new Map(), deliveries: new Map(), outbox: [] };
  private queue: Promise<unknown> = Promise.resolve();

  snapshot() {
    return {
      actions: [...this.state.actions.values()].map(clone), reports: [...this.state.reports.values()].map(clone),
      presentations: [...this.state.presentations.values()].map(clone), devices: [...this.state.devices.values()].map(clone),
      deliveries: [...this.state.deliveries.values()].map(clone), outbox: this.state.outbox.map(clone),
    };
  }

  transaction<T>(work: (uow: InteractionUnitOfWork) => Promise<T>): Promise<T> {
    const run = async () => {
      const before = clone(this.state);
      try { return await work(this.unitOfWork()); } catch (error) { this.state = before; throw error; }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async ready() { return true; }
  async close() { /* 닫을 자원 없음 */ }

  private unitOfWork(): InteractionUnitOfWork {
    const s = this.state;
    const byTime = <T extends { createdAt?: Date; receivedAt?: Date }>(a: T, b: T) =>
      (a.createdAt ?? a.receivedAt ?? new Date(0)).getTime() - (b.createdAt ?? b.receivedAt ?? new Date(0)).getTime();
    return {
      async findVehicleAction(id) { return clone(s.actions.get(id) ?? null); },
      async findVehicleActionByExecution(executionRef, attempt) {
        return clone([...s.actions.values()].find((a) => a.executionRef === executionRef && a.attempt === attempt) ?? null);
      },
      async findLatestVehicleActionByExecution(executionRef) {
        return clone([...s.actions.values()].filter((a) => a.executionRef === executionRef).sort((a, b) => b.attempt - a.attempt)[0] ?? null);
      },
      async insertVehicleAction(record) {
        if (s.actions.has(record.id)) throw new Error('duplicate vehicle action id');
        if ([...s.actions.values()].some((a) => a.executionRef === record.executionRef && a.attempt === record.attempt)) throw new Error('unique violation: vehicle_action_execution_attempt');
        s.actions.set(record.id, clone(record));
      },
      async updateVehicleAction(record) {
        if (!s.actions.has(record.id)) throw new Error('vehicle action not found');
        s.actions.set(record.id, clone(record));
      },
      async listVehicleActionsForVehicle(subjectRef, vehicleRef, statuses) {
        return [...s.actions.values()].filter((a) => a.subjectRef === subjectRef && a.vehicleRef === vehicleRef && statuses.includes(a.status)).sort(byTime).map(clone);
      },
      async findVehicleReport(id) { return clone(s.reports.get(id) ?? null); },
      async insertVehicleReport(record) {
        if (s.reports.has(record.id)) throw new Error('duplicate report id');
        s.reports.set(record.id, clone(record));
      },
      async findPresentation(requester, requestRef) {
        return clone([...s.presentations.values()].find((p) => p.requester === requester && p.requestRef === requestRef) ?? null);
      },
      async insertPresentation(record) {
        if ([...s.presentations.values()].some((p) => p.requester === record.requester && p.requestRef === record.requestRef)) throw new Error('unique violation: presentation_request_requester_ref');
        s.presentations.set(record.id, clone(record));
      },
      async updatePresentation(record) {
        if (!s.presentations.has(record.id)) throw new Error('presentation not found');
        s.presentations.set(record.id, clone(record));
      },
      async listPresentationsForSubject(subjectRef, statuses) {
        return [...s.presentations.values()].filter((p) => p.subjectRef === subjectRef && statuses.includes(p.status)).sort(byTime).map(clone);
      },
      async findDevice(subjectRef, deviceRef) {
        return clone([...s.devices.values()].find((d) => d.subjectRef === subjectRef && d.deviceRef === deviceRef) ?? null);
      },
      async insertDevice(record) { s.devices.set(record.id, clone(record)); },
      async updateDevice(record) { s.devices.set(record.id, clone(record)); },
      async listDeliveries(presentationRequestId) {
        return [...s.deliveries.values()].filter((d) => d.presentationRequestId === presentationRequestId).map(clone);
      },
      async insertDelivery(record) { s.deliveries.set(record.id, clone(record)); },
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
    };
  }
}
