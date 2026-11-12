import type {
  DELIVERY_CHANNELS, DELIVERY_STATUSES, DEVICE_KINDS, PRESENTATION_KINDS, PRESENTATION_STATUSES, REQUESTERS, TARGET_POLICIES,
  VEHICLE_ACTION_STATUSES, VEHICLE_REPORT_STATUSES,
} from './db/schema';

// M5 차량 동작 연계·M6 전달의 저장 모양과 저장소 경계. 실행 건 상태는 automation 소유라 여기서는 전달·보고 사실만 기록합니다.

export type DataMode = 'test' | 'real';
export type VehicleActionStatus = (typeof VEHICLE_ACTION_STATUSES)[number];
export type VehicleReportStatus = (typeof VEHICLE_REPORT_STATUSES)[number];
export type DeviceKind = (typeof DEVICE_KINDS)[number];
export type Requester = (typeof REQUESTERS)[number];
export type PresentationKind = (typeof PRESENTATION_KINDS)[number];
export type TargetPolicy = (typeof TARGET_POLICIES)[number];
export type PresentationStatus = (typeof PRESENTATION_STATUSES)[number];
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** M4가 보낸 차량 작업. action에는 동작 종류와 차량 화면이 보여줄 목적지·루틴 이름·예정 시각을 함께 둡니다. */
export interface VehicleActionRecord {
  id: string;
  subjectRef: string;
  vehicleRef: string;
  deviceRef: string | null;
  dataMode: DataMode;
  executionRef: string;
  routineRef: string;
  routineVersion: number;
  action: { type: 'navigate'; target: Record<string, unknown>; routineName: string; dueAt: string };
  attempt: number;
  userConfirmationRef: string | null;
  status: VehicleActionStatus;
  requestedAt: Date;
  sentAt: Date | null;
  expiresAt: Date;
  lastReportAt: Date | null;
  /** M4의 취소 요청이 차량이 가져간 뒤에 온 시각. 차량 앱이 이를 보고 cancelled 보고를 올려야 취소가 확정됩니다. */
  cancelRequestedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface VehicleReportRecord {
  id: string;
  vehicleActionId: string;
  status: VehicleReportStatus;
  sdkEvent: string | null;
  errorDetail: string | null;
  observedRange: Record<string, unknown> | null;
  reportedAt: Date | null;
  receivedAt: Date;
  forwardedAt: Date | null;
}

export interface PresentationRecord {
  id: string;
  subjectRef: string;
  dataMode: DataMode;
  requestRef: string;
  requester: Requester;
  kind: PresentationKind;
  refs: Record<string, unknown>;
  content: Record<string, unknown>;
  targetPolicy: TargetPolicy;
  expiresAt: Date | null;
  status: PresentationStatus;
  receivedAt: Date;
}

export interface DeviceRecord {
  id: string;
  subjectRef: string;
  vehicleRef: string | null;
  dataMode: DataMode;
  deviceRef: string;
  kind: DeviceKind;
  lastSeenAt: Date | null;
  registeredAt: Date;
  removedAt: Date | null;
}

export interface DeliveryRecord {
  id: string;
  presentationRequestId: string;
  deviceId: string;
  channel: DeliveryChannel;
  status: DeliveryStatus;
  at: Date;
  detail: string | null;
  receiptForwardedAt: Date | null;
}

export interface OutboxRecord {
  aggregateKind: 'vehicle_action' | 'presentation_request';
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: Date;
}
export interface StoredOutbox extends OutboxRecord {
  id: string;
  attempts: number;
  publishedAt: Date | null;
  lastError: string | null;
}

/** 한 트랜잭션 안의 저장 작업. 보고 저장과 outbox 기록이 같은 트랜잭션에 들어갑니다. */
export interface InteractionUnitOfWork {
  findVehicleAction(id: string): Promise<VehicleActionRecord | null>;
  findVehicleActionByExecution(executionRef: string, attempt: number): Promise<VehicleActionRecord | null>;
  /** 실행 건의 가장 최근 시도. 취소 요청이 vehicleActionRef 없이 올 때 씁니다. */
  findLatestVehicleActionByExecution(executionRef: string): Promise<VehicleActionRecord | null>;
  insertVehicleAction(record: VehicleActionRecord): Promise<void>;
  updateVehicleAction(record: VehicleActionRecord): Promise<void>;
  listVehicleActionsForVehicle(subjectRef: string, vehicleRef: string, statuses: readonly VehicleActionStatus[]): Promise<VehicleActionRecord[]>;
  findVehicleReport(id: string): Promise<VehicleReportRecord | null>;
  insertVehicleReport(record: VehicleReportRecord): Promise<void>;
  findPresentation(requester: Requester, requestRef: string): Promise<PresentationRecord | null>;
  insertPresentation(record: PresentationRecord): Promise<void>;
  updatePresentation(record: PresentationRecord): Promise<void>;
  listPresentationsForSubject(subjectRef: string, statuses: readonly PresentationStatus[]): Promise<PresentationRecord[]>;
  findDevice(subjectRef: string, deviceRef: string): Promise<DeviceRecord | null>;
  insertDevice(record: DeviceRecord): Promise<void>;
  updateDevice(record: DeviceRecord): Promise<void>;
  listDeliveries(presentationRequestId: string): Promise<DeliveryRecord[]>;
  insertDelivery(record: DeliveryRecord): Promise<void>;
  appendOutbox(record: OutboxRecord): Promise<void>;
  claimOutbox(limit: number): Promise<StoredOutbox[]>;
  markOutboxPublished(id: string, at: Date, note?: string | null): Promise<void>;
  markOutboxFailed(id: string, error: string): Promise<void>;
}

export interface InteractionStore {
  transaction<T>(work: (uow: InteractionUnitOfWork) => Promise<T>): Promise<T>;
  ready(): Promise<boolean>;
  close(): Promise<void>;
}

export interface Clock { now(): Date }
