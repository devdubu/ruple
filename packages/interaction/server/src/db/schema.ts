import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgSchema, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

// ruple_interaction (M5 차량 동작 연계, M6 공통 상호작용·전달).
// 표 설계 근거는 트랙 B 담당자의 DB 설계 메모(tables.md, rules.md)에 있습니다.
// 실행 건·루틴은 automation 소유이므로 ID 문자열로만 참조하고 외래 키를 두지 않습니다.
// 실행 건 상태는 바꾸지 않습니다. 전달했다는 사실과 차량 보고만 기록해 M4에 넘깁니다.

const app = pgSchema('app');
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const oneOf = (column: string, values: readonly string[]) => sql.raw(`"${column}" in (${values.map((v) => `'${v}'`).join(', ')})`);

// 기초팀의 개발 DB 도구(db:up·db:verify)가 이 표를 시드·검증합니다. 업무 모델이 아니므로 그대로 둡니다.
export const developmentProbe = app.table('development_probe', {
  id: text('id').primaryKey(),
  value: text('value').notNull(),
  observedAt: timestamptz('observed_at').notNull(),
});

export const DATA_MODES = ['test', 'real'] as const;
export const VEHICLE_ACTION_STATUSES = ['received', 'sent', 'accepted', 'in_progress', 'succeeded', 'failed', 'cancelled', 'unconfirmed'] as const;
export const VEHICLE_REPORT_STATUSES = ['accepted', 'in_progress', 'succeeded', 'failed', 'cancelled'] as const;
export const SDK_EVENTS = ['route_started', 'route_guiding', 'route_cancelled', 'destination_arrived'] as const;
export const DEVICE_KINDS = ['phone', 'car'] as const;
export const REQUESTERS = ['context', 'automation'] as const;
export const PRESENTATION_KINDS = ['proposal', 'reminder', 'execution_confirm', 'execution_status', 'management_result'] as const;
export const TARGET_POLICIES = ['phone', 'car', 'any'] as const;
export const PRESENTATION_STATUSES = ['pending', 'delivered', 'undelivered', 'expired'] as const;
export const DELIVERY_CHANNELS = ['screen', 'push', 'voice'] as const;
export const DELIVERY_STATUSES = ['delivered', 'undelivered', 'seen', 'acted'] as const;
export const RESPONSE_ACTIONS = ['approve', 'approve_modified', 'reject', 'postpone', 'snooze', 'cancel', 'confirm_now', 'skip', 'visited', 'dismiss'] as const;
export const FORWARD_TARGETS = ['context', 'automation'] as const;
export const FORWARD_STATES = ['pending', 'succeeded', 'failed', 'conflict', 'unknown'] as const;

const auditColumns = {
  createdAt: timestamptz('created_at').notNull(),
  updatedAt: timestamptz('updated_at').notNull(),
};

// 차량 작업. M4가 보낸 VehicleActionRequest 한 건이며, 재시도는 attempt만 다른 새 줄입니다.
export const vehicleAction = app.table('vehicle_action', {
  id: uuid('id').primaryKey(),
  subjectRef: text('subject_ref').notNull(),
  vehicleRef: text('vehicle_ref').notNull(),
  deviceRef: text('device_ref'),
  dataMode: text('data_mode').notNull(),
  executionRef: text('execution_ref').notNull(),
  routineRef: text('routine_ref').notNull(),
  routineVersion: integer('routine_version').notNull(),
  action: jsonb('action').notNull(),
  attempt: integer('attempt').notNull().default(0),
  userConfirmationRef: text('user_confirmation_ref'),
  status: text('status').notNull(),
  requestedAt: timestamptz('requested_at').notNull(),
  sentAt: timestamptz('sent_at'),
  expiresAt: timestamptz('expires_at').notNull(),
  lastReportAt: timestamptz('last_report_at'),
  cancelRequestedAt: timestamptz('cancel_requested_at'),
  ...auditColumns,
}, (t) => [
  unique('vehicle_action_execution_attempt').on(t.executionRef, t.attempt),
  check('vehicle_action_data_mode', oneOf('data_mode', DATA_MODES)),
  check('vehicle_action_status', oneOf('status', VEHICLE_ACTION_STATUSES)),
  check('vehicle_action_attempt_non_negative', sql`"attempt" >= 0`),
  index('vehicle_action_vehicle_status').on(t.vehicleRef, t.status),
]);

// 차량 앱 보고. 받은 그대로 쌓고 판정은 M4가 합니다. 도착 이벤트도 방문 완료로 쓰지 않습니다.
export const vehicleActionReport = app.table('vehicle_action_report', {
  id: uuid('id').primaryKey(),
  vehicleActionId: uuid('vehicle_action_id').notNull().references(() => vehicleAction.id),
  status: text('status').notNull(),
  sdkEvent: text('sdk_event'),
  errorDetail: text('error_detail'),
  observedRange: jsonb('observed_range'),
  reportedAt: timestamptz('reported_at'),
  receivedAt: timestamptz('received_at').notNull(),
  forwardedAt: timestamptz('forwarded_at'),
}, (t) => [
  check('vehicle_action_report_status', oneOf('status', VEHICLE_REPORT_STATUSES)),
  check('vehicle_action_report_sdk_event', sql`"sdk_event" is null or ${oneOf('sdk_event', SDK_EVENTS)}`),
  index('vehicle_action_report_action_received').on(t.vehicleActionId, t.receivedAt),
]);

// 연결된 기기. 푸시 토큰 같은 비밀값은 두지 않습니다.
export const device = app.table('device', {
  id: uuid('id').primaryKey(),
  subjectRef: text('subject_ref').notNull(),
  vehicleRef: text('vehicle_ref'),
  dataMode: text('data_mode').notNull(),
  deviceRef: text('device_ref').notNull(),
  kind: text('kind').notNull(),
  lastSeenAt: timestamptz('last_seen_at'),
  registeredAt: timestamptz('registered_at').notNull(),
  removedAt: timestamptz('removed_at'),
}, (t) => [
  unique('device_subject_device').on(t.subjectRef, t.deviceRef),
  check('device_data_mode', oneOf('data_mode', DATA_MODES)),
  check('device_kind', oneOf('kind', DEVICE_KINDS)),
]);

// 표시 요청. M2·M3·M4가 보낸 PresentationRequest 한 건입니다.
export const presentationRequest = app.table('presentation_request', {
  id: uuid('id').primaryKey(),
  subjectRef: text('subject_ref').notNull(),
  dataMode: text('data_mode').notNull(),
  requestRef: text('request_ref').notNull(),
  requester: text('requester').notNull(),
  kind: text('kind').notNull(),
  refs: jsonb('refs').notNull(),
  content: jsonb('content').notNull(),
  targetPolicy: text('target_policy').notNull(),
  expiresAt: timestamptz('expires_at'),
  status: text('status').notNull(),
  receivedAt: timestamptz('received_at').notNull(),
}, (t) => [
  unique('presentation_request_requester_ref').on(t.requester, t.requestRef),
  check('presentation_request_data_mode', oneOf('data_mode', DATA_MODES)),
  check('presentation_request_requester', oneOf('requester', REQUESTERS)),
  check('presentation_request_kind', oneOf('kind', PRESENTATION_KINDS)),
  check('presentation_request_target_policy', oneOf('target_policy', TARGET_POLICIES)),
  check('presentation_request_status', oneOf('status', PRESENTATION_STATUSES)),
  index('presentation_request_subject_status').on(t.subjectRef, t.status),
]);

// 기기별 전달. 한 요청이 폰과 차에 각각 가면 줄이 둘이고 상태는 앞으로만 갑니다.
export const delivery = app.table('delivery', {
  id: uuid('id').primaryKey(),
  presentationRequestId: uuid('presentation_request_id').notNull().references(() => presentationRequest.id),
  deviceId: uuid('device_id').notNull().references(() => device.id),
  channel: text('channel').notNull(),
  status: text('status').notNull(),
  at: timestamptz('at').notNull(),
  detail: text('detail'),
  receiptForwardedAt: timestamptz('receipt_forwarded_at'),
}, (t) => [
  check('delivery_channel', oneOf('channel', DELIVERY_CHANNELS)),
  check('delivery_status', oneOf('status', DELIVERY_STATUSES)),
  index('delivery_request').on(t.presentationRequestId),
]);

// 사용자 응답. M6는 기록하고 소유 모듈에 넘기기만 하며 상태를 바꾸지 않습니다.
export const userResponse = app.table('user_response', {
  id: uuid('id').primaryKey(),
  subjectRef: text('subject_ref').notNull(),
  deviceRef: text('device_ref'),
  deliveryId: uuid('delivery_id').notNull().references(() => delivery.id),
  action: text('action').notNull(),
  payload: jsonb('payload'),
  commandRef: text('command_ref').notNull(),
  seenVersion: text('seen_version'),
  respondedAt: timestamptz('responded_at').notNull(),
  forwardTarget: text('forward_target').notNull(),
  forwardState: text('forward_state').notNull(),
  forwardStateAt: timestamptz('forward_state_at'),
}, (t) => [
  unique('user_response_subject_command').on(t.subjectRef, t.commandRef),
  check('user_response_action', oneOf('action', RESPONSE_ACTIONS)),
  check('user_response_forward_target', oneOf('forward_target', FORWARD_TARGETS)),
  check('user_response_forward_state', oneOf('forward_state', FORWARD_STATES)),
]);

// 명령 중복 방지와 발행할 사건. automation과 같은 모양입니다.
export const commandReceipt = app.table('command_receipt', {
  id: uuid('id').primaryKey(),
  subjectRef: text('subject_ref').notNull(),
  deviceRef: text('device_ref'),
  commandRef: text('command_ref').notNull(),
  requestDigest: text('request_digest').notNull(),
  kind: text('kind').notNull(),
  targetRef: text('target_ref'),
  seenVersion: integer('seen_version'),
  result: jsonb('result').notNull(),
  receivedAt: timestamptz('received_at').notNull(),
}, (t) => [
  unique('command_receipt_subject_command').on(t.subjectRef, t.commandRef),
]);

export const outbox = app.table('outbox', {
  id: uuid('id').primaryKey(),
  aggregateKind: text('aggregate_kind').notNull(),
  aggregateId: uuid('aggregate_id').notNull(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: timestamptz('created_at').notNull(),
  publishedAt: timestamptz('published_at'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
}, (t) => [
  index('outbox_unpublished').on(t.createdAt).where(sql`"published_at" is null`),
]);
