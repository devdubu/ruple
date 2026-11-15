import { randomUUID } from 'node:crypto';
import { InteractionError } from './errors';
import type {
  Clock, DeviceKind, InteractionStore, InteractionUnitOfWork, PresentationRecord, VehicleActionRecord, VehicleActionStatus, VehicleReportRecord, VehicleReportStatus,
} from './types';

// M5 차량 동작 연계·M6 전달 서비스.
//  - M4(automation)의 outbox에서 온 차량 작업 요청·표시 요청·취소 요청을 받아 저장합니다. 같은 사건이 다시 와도 한 번으로 칩니다.
//  - 차량 화면(차량 앱 대역)이 자기 차량의 작업을 가져가면 '전달됨(sent)'이고, 접수·시작·종료·실패 보고를 올리면 기록한 뒤 M4로 넘길 사건을 outbox에 둡니다.
//  - 알림(표시 요청)은 기기 화면이 가져가는 순간 '전달됨'이고, 그 전달 결과를 M4로 넘깁니다. 전달됨은 사용자가 봤다·다녀왔다가 아닙니다.
// 실행 건 상태는 바꾸지 않습니다. 그건 M4가 보고를 받아 정합니다.

export interface Actor {
  subjectRef: string;
  deviceRef: string | null;
  vehicleRef: string | null;
  dataMode: 'test' | 'real';
}

/**
 * 취소 요청을 보낸 쪽. serverCall은 M4가 보낸 서버 사이 호출로 믿는 경우입니다(지금은 개발 신원만).
 * 그 밖의 호출은 작업 주인만 보낼 수 있습니다. 같은 컨트롤러의 requireServerCall과 같은 규칙입니다.
 * 🚧 서버 사이 신원이 정해지면 serverCall은 그 신원으로만 참이 됩니다.
 */
export interface CancelRequester { subjectRef: string; serverCall: boolean }

export interface Result { status: number; body: unknown }

export interface VehicleActionView {
  id: string;
  executionRef: string;
  routineRef: string;
  routineVersion: number;
  attempt: number;
  status: VehicleActionStatus;
  routineName: string;
  dueAt: string;
  expiresAt: string;
  target: Record<string, unknown>;
  requestedAt: string;
  sentAt: string | null;
  lastReportAt: string | null;
  /** 차량이 가져간 뒤 취소 요청이 온 시각. 차량 화면은 이 값이 있으면 cancelled를 보고해 취소를 확정합니다. */
  cancelRequestedAt: string | null;
}

export interface PresentationView {
  id: string;
  executionRef: string | null;
  kind: string;
  message: string | null;
  routineName: string | null;
  dueAt: string | null;
  target: Record<string, unknown> | null;
  status: string;
  receivedAt: string;
}

export interface VehicleReportInput {
  /** 보고 ID(UUID). 차량 화면이 만들고, 같은 값이 다시 오면 처음과 같게 처리 */
  reportRef: string;
  status: VehicleReportStatus;
  sdkEvent?: string;
  errorDetail?: string;
  reportedAt?: string;
}

/** 차량이 가져갈 수 있는 상태. 끝난 작업은 다시 주지 않습니다. */
export const OPEN_ACTION_STATUSES: readonly VehicleActionStatus[] = ['received', 'sent', 'accepted', 'in_progress'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid = (what: string): never => { throw new InteractionError('invalid', what); };
type Rec = Record<string, unknown>;
const rec = (value: unknown, what: string): Rec => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : invalid(`${what} must be an object`));
const str = (value: unknown, what: string, max = 200): string => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : invalid(`${what} must be a string`));
const nullableStr = (value: unknown, what: string, max = 200): string | null => (value === null || value === undefined ? null : str(value, what, max));
const uuid = (value: unknown, what: string): string => (typeof value === 'string' && UUID.test(value) ? value : invalid(`${what} must be a UUID`));
const instant = (value: unknown, what: string): Date => {
  const date = typeof value === 'string' ? new Date(value) : new Date(Number.NaN);
  return Number.isNaN(date.getTime()) ? invalid(`${what} must be an instant`) : date;
};
const int = (value: unknown, what: string, min: number): number => (Number.isInteger(value) && (value as number) >= min ? (value as number) : invalid(`${what} must be an integer`));
const dataMode = (value: unknown): 'test' | 'real' => (value === 'test' || value === 'real' ? value : invalid('dataMode is out of range'));

export class InteractionService {
  constructor(private readonly store: InteractionStore, private readonly clock: Clock) {}

  /** M4의 VehicleActionRequest. vehicleActionRef가 작업 ID입니다. 같은 사건은 처음 저장한 작업을 돌려줍니다. */
  async receiveVehicleAction(body: unknown): Promise<Result> {
    const v = rec(body, 'event');
    if (v.eventType !== 'VehicleActionRequest') invalid('eventType');
    const id = uuid(v.vehicleActionRef, 'vehicleActionRef');
    const action = rec(v.action, 'action');
    if (action.type !== 'navigate') invalid('action.type must be navigate');
    const record: VehicleActionRecord = {
      id, subjectRef: str(v.subjectRef, 'subjectRef'), vehicleRef: str(v.vehicleRef, 'vehicleRef'), deviceRef: null, dataMode: dataMode(v.dataMode),
      executionRef: uuid(v.executionId, 'executionId'), routineRef: uuid(v.routineId, 'routineId'), routineVersion: int(v.routineVersion, 'routineVersion', 1),
      action: { type: 'navigate', target: rec(action.target ?? v.target, 'target'), routineName: str(v.routineName, 'routineName', 60), dueAt: instant(v.dueAt, 'dueAt').toISOString() },
      attempt: int(v.attempt, 'attempt', 0), userConfirmationRef: null, status: 'received',
      requestedAt: instant(v.occurredAt, 'occurredAt'), sentAt: null, expiresAt: instant(v.expiresAt, 'expiresAt'), lastReportAt: null, cancelRequestedAt: null,
      createdAt: this.clock.now(), updatedAt: this.clock.now(),
    };
    return this.store.transaction(async (uow) => {
      const existing = (await uow.findVehicleAction(id)) ?? (await uow.findVehicleActionByExecution(record.executionRef, record.attempt));
      if (existing) return { status: 200, body: receipt(existing) };
      await uow.insertVehicleAction(record);
      return { status: 201, body: receipt(record) };
    });
  }

  /** 차량 화면이 자기 차량의 열린 작업을 가져갑니다. 처음 가져가는 순간 전달됨(sent)으로 표시합니다. */
  async listVehicleActions(actor: Actor): Promise<VehicleActionView[]> {
    if (!actor.vehicleRef) throw new InteractionError('invalid', 'the caller has no vehicle');
    return this.store.transaction(async (uow) => {
      const rows = await uow.listVehicleActionsForVehicle(actor.subjectRef, actor.vehicleRef!, OPEN_ACTION_STATUSES);
      const now = this.clock.now();
      const views: VehicleActionView[] = [];
      for (const row of rows) {
        if (row.status === 'received') {
          row.status = 'sent'; row.sentAt = now; row.deviceRef = actor.deviceRef; row.updatedAt = now;
          await uow.updateVehicleAction(row);
        }
        views.push(toActionView(row));
      }
      return views;
    });
  }

  /**
   * 차량 화면의 보고. 작업 상태를 앞으로만 옮기고, 같은 실행 건의 M4 전이를 위해 VehicleActionReport를 outbox에 둡니다.
   * 순서가 어긋난 보고(시작 전에 종료 등)는 409. 같은 reportRef는 처음과 같게 200.
   */
  async reportVehicleAction(actor: Actor, id: string, input: VehicleReportInput): Promise<Result> {
    const reportId = uuid(input.reportRef, 'reportRef');
    const reportedAt = input.reportedAt === undefined ? null : instant(input.reportedAt, 'reportedAt');
    return this.store.transaction(async (uow) => {
      const action = await uow.findVehicleAction(id);
      if (!action || action.subjectRef !== actor.subjectRef) throw new InteractionError('not_found');
      // 보고는 그 작업을 받은 차량만 합니다. 차량 신원이 없는 호출(폰 등)은 대조할 수 없으므로 막습니다(계약 README: 신원의 차량 = 작업의 차량).
      if (!actor.vehicleRef || action.vehicleRef !== actor.vehicleRef) throw new InteractionError('not_found');
      if (await uow.findVehicleReport(reportId)) return { status: 200, body: toActionView(action) };
      const next = nextActionStatus(action.status, input.status);
      if (!next) throw new InteractionError('state_conflict', `cannot report ${input.status} from ${action.status}`);
      const now = this.clock.now();
      const report: VehicleReportRecord = {
        id: reportId, vehicleActionId: action.id, status: input.status, sdkEvent: input.sdkEvent ?? null, errorDetail: input.errorDetail ?? null,
        observedRange: null, reportedAt, receivedAt: now, forwardedAt: null,
      };
      await uow.insertVehicleReport(report);
      action.status = next; action.lastReportAt = now; action.updatedAt = now;
      if (!action.deviceRef) action.deviceRef = actor.deviceRef;
      await uow.updateVehicleAction(action);
      await uow.appendOutbox({
        aggregateKind: 'vehicle_action', aggregateId: action.id, eventType: 'VehicleActionReport', createdAt: now,
        payload: { executionRef: action.executionRef, subjectRef: action.subjectRef, reportRef: report.id, status: input.status, reportedAt: (reportedAt ?? now).toISOString(), detail: input.errorDetail ?? null },
      });
      return { status: 201, body: toActionView(action) };
    });
  }

  /**
   * M4의 ExecutionCancelRequested. 아직 차량이 가져가지 않은 작업은 여기서 취소하고 M4에 취소 보고를 보냅니다.
   * 이미 차량이 가져간 작업은 접수(202)하고 취소 요청 시각만 적습니다. 차량 화면이 다음 조회에서 그 시각을 보고 cancelled를 보고해야 취소가 확정됩니다.
   * 차량이 끝내 응답하지 않으면 M4가 만료시킵니다. 🚧 실제 차량 앱(Pleos SDK)이 안내를 멈추는 길은 M5 차량 계약에서.
   */
  async cancelRequest(body: unknown, requester: CancelRequester): Promise<Result> {
    const v = rec(body, 'event');
    if (v.eventType !== 'ExecutionCancelRequested') invalid('eventType');
    const eventId = uuid(v.eventId, 'eventId');
    const executionRef = uuid(v.executionId, 'executionId');
    const actionRef = v.vehicleActionRef === null || v.vehicleActionRef === undefined ? null : uuid(v.vehicleActionRef, 'vehicleActionRef');
    return this.store.transaction(async (uow) => {
      const action = actionRef ? await uow.findVehicleAction(actionRef) : await uow.findLatestVehicleActionByExecution(executionRef);
      if (!action || action.executionRef !== executionRef) throw new InteractionError('not_found');
      // 다른 사용자의 작업은 없는 것과 같습니다. 이 검사가 없으면 실행 건 ID만 알아도 남의 길안내를 취소시킬 수 있습니다.
      if (!requester.serverCall && action.subjectRef !== requester.subjectRef) throw new InteractionError('not_found');
      if (!OPEN_ACTION_STATUSES.includes(action.status)) return { status: 200, body: { outcome: 'already_final', vehicleActionId: action.id, status: action.status } };
      const now = this.clock.now();
      if (action.status !== 'received') {
        if (!action.cancelRequestedAt) {
          action.cancelRequestedAt = now; action.updatedAt = now;
          await uow.updateVehicleAction(action);
        }
        return { status: 202, body: { outcome: 'forwarded', vehicleActionId: action.id, status: action.status, cancelRequestedAt: action.cancelRequestedAt.toISOString() } };
      }
      const reportId = randomUUID();
      await uow.insertVehicleReport({ id: reportId, vehicleActionId: action.id, status: 'cancelled', sdkEvent: null, errorDetail: `cancel requested (${eventId})`, observedRange: null, reportedAt: null, receivedAt: now, forwardedAt: null });
      action.status = 'cancelled'; action.lastReportAt = now; action.updatedAt = now;
      await uow.updateVehicleAction(action);
      await uow.appendOutbox({
        aggregateKind: 'vehicle_action', aggregateId: action.id, eventType: 'VehicleActionReport', createdAt: now,
        payload: { executionRef: action.executionRef, subjectRef: action.subjectRef, reportRef: reportId, status: 'cancelled', reportedAt: now.toISOString(), detail: null },
      });
      return { status: 200, body: { outcome: 'cancelled', vehicleActionId: action.id, status: action.status } };
    });
  }

  /** M4의 PresentationRequest(알림). presentationRef가 요청 키입니다. 같은 사건은 처음 저장한 요청을 돌려줍니다. */
  async receivePresentation(body: unknown): Promise<Result> {
    const v = rec(body, 'event');
    if (v.eventType !== 'PresentationRequest') invalid('eventType');
    const requestRef = uuid(v.presentationRef, 'presentationRef');
    const kind = v.kind === 'reminder' ? 'reminder' : invalid('kind must be reminder');
    const targetPolicy = v.targetPolicy === 'phone' || v.targetPolicy === 'car' || v.targetPolicy === 'any' ? v.targetPolicy : invalid('targetPolicy');
    const record: PresentationRecord = {
      id: randomUUID(), subjectRef: str(v.subjectRef, 'subjectRef'), dataMode: dataMode(v.dataMode), requestRef, requester: 'automation', kind,
      refs: { executionRef: uuid(v.executionId, 'executionId'), routineRef: uuid(v.routineId, 'routineId'), routineVersion: int(v.routineVersion, 'routineVersion', 1), vehicleRef: nullableStr(v.vehicleRef, 'vehicleRef') },
      content: { message: nullableStr(v.message, 'message', 200), routineName: str(v.routineName, 'routineName', 60), dueAt: instant(v.dueAt, 'dueAt').toISOString(), target: v.target === undefined ? null : rec(v.target, 'target') },
      targetPolicy, expiresAt: v.expiresAt === null || v.expiresAt === undefined ? null : instant(v.expiresAt, 'expiresAt'), status: 'pending', receivedAt: this.clock.now(),
    };
    return this.store.transaction(async (uow) => {
      const existing = await uow.findPresentation('automation', requestRef);
      if (existing) return { status: 200, body: { presentationId: existing.id, executionRef: existing.refs.executionRef, status: existing.status } };
      await uow.insertPresentation(record);
      return { status: 201, body: { presentationId: record.id, executionRef: record.refs.executionRef, status: record.status } };
    });
  }

  /**
   * 기기 화면이 자기 알림을 가져갑니다. 처음 가져가는 기기에 전달 기록을 남기고 요청을 '전달됨'으로 바꾼 뒤 M4로 DeliveryReceipt를 보냅니다.
   * 전달됨은 화면에 보였다는 것이지 사용자가 봤다·다녀왔다가 아닙니다.
   */
  async listPresentations(actor: Actor, deviceKind: DeviceKind): Promise<PresentationView[]> {
    if (!actor.deviceRef) throw new InteractionError('invalid', 'the caller has no device');
    return this.store.transaction(async (uow) => {
      const now = this.clock.now();
      const device = await this.touchDevice(uow, actor, deviceKind, now);
      const rows = await uow.listPresentationsForSubject(actor.subjectRef, ['pending', 'delivered']);
      const views: PresentationView[] = [];
      for (const row of rows) {
        if (row.targetPolicy !== 'any' && row.targetPolicy !== deviceKind) continue;
        if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) continue;
        const deliveries = await uow.listDeliveries(row.id);
        if (!deliveries.some((d) => d.deviceId === device.id)) {
          const deliveryId = randomUUID();
          await uow.insertDelivery({ id: deliveryId, presentationRequestId: row.id, deviceId: device.id, channel: 'screen', status: 'delivered', at: now, detail: null, receiptForwardedAt: null });
          if (row.status === 'pending') {
            row.status = 'delivered';
            await uow.updatePresentation(row);
            await uow.appendOutbox({
              aggregateKind: 'presentation_request', aggregateId: row.id, eventType: 'DeliveryReceipt', createdAt: now,
              payload: { executionRef: row.refs.executionRef, subjectRef: row.subjectRef, reportRef: deliveryId, status: 'delivered', reportedAt: now.toISOString(), detail: null },
            });
          }
        }
        views.push(toPresentationView(row));
      }
      return views;
    });
  }

  private async touchDevice(uow: InteractionUnitOfWork, actor: Actor, kind: DeviceKind, now: Date) {
    const existing = await uow.findDevice(actor.subjectRef, actor.deviceRef!);
    if (existing) {
      existing.lastSeenAt = now; existing.kind = kind; existing.vehicleRef = actor.vehicleRef ?? existing.vehicleRef; existing.removedAt = null;
      await uow.updateDevice(existing);
      return existing;
    }
    const device = { id: randomUUID(), subjectRef: actor.subjectRef, vehicleRef: actor.vehicleRef, dataMode: actor.dataMode, deviceRef: actor.deviceRef!, kind, lastSeenAt: now, registeredAt: now, removedAt: null };
    await uow.insertDevice(device);
    return device;
  }
}

/** 차량 작업 상태는 앞으로만 갑니다. 접수는 전달 전·후 모두 가능하고, 종료는 시작한 뒤에만 가능합니다. */
export function nextActionStatus(current: VehicleActionStatus, report: VehicleReportStatus): VehicleActionStatus | null {
  const open = OPEN_ACTION_STATUSES.includes(current);
  switch (report) {
    case 'accepted': return current === 'received' || current === 'sent' ? 'accepted' : null;
    case 'in_progress': return current === 'received' || current === 'sent' || current === 'accepted' ? 'in_progress' : null;
    case 'succeeded': return current === 'in_progress' ? 'succeeded' : null;
    case 'failed': return open ? 'failed' : null;
    case 'cancelled': return open ? 'cancelled' : null;
  }
  return null;
}

const receipt = (action: VehicleActionRecord) => ({ vehicleActionId: action.id, executionRef: action.executionRef, status: action.status });

export function toActionView(row: VehicleActionRecord): VehicleActionView {
  return {
    id: row.id, executionRef: row.executionRef, routineRef: row.routineRef, routineVersion: row.routineVersion, attempt: row.attempt, status: row.status,
    routineName: row.action.routineName, dueAt: row.action.dueAt, expiresAt: row.expiresAt.toISOString(), target: row.action.target,
    requestedAt: row.requestedAt.toISOString(), sentAt: row.sentAt?.toISOString() ?? null, lastReportAt: row.lastReportAt?.toISOString() ?? null,
    cancelRequestedAt: row.cancelRequestedAt?.toISOString() ?? null,
  };
}

export function toPresentationView(row: PresentationRecord): PresentationView {
  const content = row.content as { message?: string | null; routineName?: string | null; dueAt?: string | null; target?: Record<string, unknown> | null };
  return {
    id: row.id, executionRef: typeof row.refs.executionRef === 'string' ? row.refs.executionRef : null, kind: row.kind,
    message: content.message ?? null, routineName: content.routineName ?? null, dueAt: content.dueAt ?? null, target: content.target ?? null,
    status: row.status, receivedAt: row.receivedAt.toISOString(),
  };
}
