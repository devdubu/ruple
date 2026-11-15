import type { APPROVED_FROM, COMMAND_KINDS, DATA_MODES, ROUTINE_KINDS, ROUTINE_SOURCES, ROUTINE_STATUSES } from '../db/schema';
import type { ExecutionEvent, ExecutionState } from '../domain/execution';
import type { Schedule } from '../domain/schedule';

// M3 루틴 관리의 저장 모양과 저장소 경계. 서비스 계층은 이 인터페이스만 보고, Drizzle·메모리 구현이 뒤에 붙습니다.

export type DataMode = (typeof DATA_MODES)[number];
export type RoutineKind = (typeof ROUTINE_KINDS)[number];
export type RoutineStatus = (typeof ROUTINE_STATUSES)[number];
export type RoutineSource = (typeof ROUTINE_SOURCES)[number];
export type ApprovedFrom = (typeof APPROVED_FROM)[number];
export type CommandKind = (typeof COMMAND_KINDS)[number];

/**
 * 이동형 루틴의 목적지. 내비 즐겨찾기·최근 목적지 모양을 따르고 승인 시 복사해 둡니다. 🚧 좌표는 내비가 주면 채움
 * 트랙 A 제안에서 온 장소는 placeId(트랙 A 장소 ID)를 함께 두고, 내비 POI를 모르면 poiId가 null입니다(알림형만 허용).
 */
export interface PlaceTarget {
  placeId?: string;
  poiId: string | null;
  name: string;
  address: string;
  category?: 'HOME' | 'OFFICE' | 'OTHER';
  latitude?: number;
  longitude?: number;
}
/** 상태형 루틴의 대상(엔진오일 등). 🚧 종류는 트랙 A 계약 확정 후 */
export interface StateTarget { subject: string }
export type RoutineTarget = PlaceTarget | StateTarget;

export type RoutineAction = { type: 'navigate' } | { type: 'notify'; message?: string };

export interface RoutineRecord {
  id: string;
  subjectRef: string;
  vehicleRef: string | null;
  dataMode: DataMode;
  name: string;
  kind: RoutineKind;
  currentVersion: number;
  status: RoutineStatus;
  source: RoutineSource;
  proposalRef: string | null;
  proposalVersion: number | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RoutineVersionRecord {
  routineId: string;
  version: number;
  target: RoutineTarget;
  schedule: Schedule;
  conditions: unknown | null;
  action: RoutineAction;
  approvedAt: Date;
  approvedFrom: ApprovedFrom | null;
  userEdited: boolean;
  changeNote: string | null;
  commandRef: string;
}

/** 실행 건을 어느 사용자·차량·자료 모드로 저장할지. 상태 자체는 domain의 ExecutionState입니다. */
export interface ExecutionOwner { subjectRef: string; vehicleRef: string | null; dataMode: DataMode }
export type StoredExecution = ExecutionState & ExecutionOwner;

/** 사용자 범위의 실행 건 조회 조건. 예정 시각 구간·상태·키셋 커서(due_at, id)를 조합합니다. */
export interface ExecutionQuery {
  dueFrom?: Date;
  dueTo?: Date;
  statuses?: readonly ExecutionState['status'][];
  /** 내림차순 조회에서 이 키보다 앞(더 이른 due_at, 같으면 더 작은 id)만 */
  before?: { dueAt: Date; id: string };
  order: 'asc' | 'desc';
  limit?: number;
}

export interface ReceiptResult { status: number; body: unknown }

export interface StoredReceipt {
  subjectRef: string;
  deviceRef: string | null;
  commandRef: string;
  requestDigest: string;
  kind: CommandKind;
  targetRef: string | null;
  seenVersion: number | null;
  result: ReceiptResult;
  receivedAt: Date;
}

export interface OutboxRecord {
  aggregateKind: 'routine' | 'execution';
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: Date;
}
/** 발행 대기 중인 outbox 줄. 발행 워커가 읽고 결과를 기록합니다. */
export interface StoredOutbox extends OutboxRecord {
  id: string;
  attempts: number;
  publishedAt: Date | null;
  lastError: string | null;
}

/** 한 트랜잭션 안에서 쓰는 저장 작업. 명령 영수증과 상태 변경이 같은 트랜잭션에 들어가야 합니다. */
export interface RoutineUnitOfWork {
  findReceipt(subjectRef: string, commandRef: string): Promise<StoredReceipt | null>;
  saveReceipt(receipt: StoredReceipt): Promise<void>;
  listRoutines(subjectRef: string): Promise<RoutineRecord[]>;
  findRoutine(subjectRef: string, routineId: string): Promise<RoutineRecord | null>;
  /** 같은 제안을 두 번 승인하지 않기 위한 조회. 삭제된 루틴도 포함합니다. */
  findRoutineByProposal(subjectRef: string, proposalRef: string): Promise<RoutineRecord | null>;
  findVersion(routineId: string, version: number): Promise<RoutineVersionRecord | null>;
  insertRoutine(routine: RoutineRecord, version: RoutineVersionRecord): Promise<void>;
  updateRoutine(routine: RoutineRecord): Promise<void>;
  insertVersion(version: RoutineVersionRecord): Promise<void>;
  /** 끝나지 않은 실행 건(planned·due·snoozed·requested·accepted·in_progress). */
  listOpenExecutions(routineIds: string[]): Promise<ExecutionState[]>;
  insertExecution(execution: ExecutionState, owner: ExecutionOwner, event: ExecutionEvent): Promise<void>;
  updateExecution(execution: ExecutionState, event: ExecutionEvent): Promise<void>;
  /** 차량에 취소 요청을 보낸 시각만 적습니다. 상태 전이가 아니라 이력도 statusChangedAt도 건드리지 않습니다. */
  markCancelRequested(executionId: string, at: Date): Promise<void>;
  /** 사용자 소유인 실행 건 하나. 다른 사용자의 건은 없는 것과 같습니다. */
  findExecution(subjectRef: string, executionId: string): Promise<StoredExecution | null>;
  listExecutionsForSubject(subjectRef: string, query: ExecutionQuery): Promise<StoredExecution[]>;
  /** 전이 이력을 at 오름차순으로. 화면 타임라인용 */
  listExecutionEvents(executionIds: string[]): Promise<ExecutionEvent[]>;
  appendOutbox(record: OutboxRecord): Promise<void>;
  /** 아직 발행하지 않은 사건을 오래된 순으로. DB 구현은 잠근 줄을 건너뛰어 워커 둘이 같은 줄을 집지 않게 합니다. */
  claimOutbox(limit: number): Promise<StoredOutbox[]>;
  markOutboxPublished(id: string, at: Date, note?: string | null): Promise<void>;
  markOutboxFailed(id: string, error: string): Promise<void>;
}

export interface StoredPolicy {
  subjectRef: string;
  routineId: string | null;
  leadTimeS: number | null;
  snoozeS: number | null;
  maxSnoozes: number | null;
  repeatIntervalS: number | null;
  maxRepeats: number | null;
  quietHours: unknown | null;
}

export interface TestClockRecord {
  subjectRef: string;
  mode: 'fixed' | 'offset';
  fixedAt: Date | null;
  offsetS: number | null;
  updatedAt: Date;
}

/** 판정 루프가 쓰는 읽기·쓰기. 사용자 범위를 넘어 켜진 루틴 전체를 봅니다. */
export interface SchedulerUnitOfWork extends RoutineUnitOfWork {
  listActiveRoutines(): Promise<Array<{ routine: RoutineRecord; version: RoutineVersionRecord }>>;
  /**
   * 같은 차량에서 차량 전달 대기~안내 중인 길안내 건. 한 차량에 길안내 하나 규칙에 씁니다.
   * 차량에 보낸 건(vehicleActionRef 있음)만 셉니다. 같은 차량 루틴의 알림(장주기·정비)은 폰에 떠 있어도 차량을 붙잡지 않습니다.
   */
  listActiveExecutionsForVehicle(vehicleRef: string): Promise<ExecutionState[]>;
  findPolicy(subjectRef: string, routineId: string): Promise<StoredPolicy | null>;
  getTestClock(subjectRef: string): Promise<TestClockRecord | null>;
  saveTestClock(record: TestClockRecord): Promise<void>;
}

export interface RoutineStore {
  schedulerTransaction<T>(work: (uow: SchedulerUnitOfWork) => Promise<T>): Promise<T>;
  transaction<T>(work: (uow: RoutineUnitOfWork) => Promise<T>): Promise<T>;
  ready(): Promise<boolean>;
  close(): Promise<void>;
}

export { OPEN_EXECUTION_STATUSES } from '../db/schema';
