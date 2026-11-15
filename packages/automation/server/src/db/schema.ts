import { sql } from 'drizzle-orm';
import {
  boolean, check, foreignKey, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

// ruple_automation (M3 루틴 관리, M4 조건 판정·실행 조정).
// 표 설계 근거는 트랙 B 담당자의 DB 설계 메모(tables.md, rules.md)에 있습니다.
// 다른 서비스의 값(사용자·차량·기기·제안·근거)은 ID 문자열로만 참조하고 외래 키를 두지 않습니다.
// ID는 앱이 만든 UUID, 시각은 timestamptz(UTC), 정해진 값만 들어가는 열은 text + CHECK입니다.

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
export const ROUTINE_KINDS = ['movement', 'state'] as const;
export const ROUTINE_STATUSES = ['active', 'inactive', 'deleted'] as const;
export const ROUTINE_SOURCES = ['proposal', 'manual'] as const;
export const APPROVED_FROM = ['phone', 'car'] as const;
export const EXECUTION_STATUSES = [
  'planned', 'due', 'requested', 'accepted', 'in_progress', 'succeeded',
  'failed', 'unconfirmed', 'snoozed', 'cancelled', 'expired',
] as const;
export const OPEN_EXECUTION_STATUSES = ['planned', 'due', 'snoozed', 'requested', 'accepted', 'in_progress'] as const;
export const CANCEL_REASONS = ['user_skip', 'user_cancel', 'routine_changed', 'routine_deleted', 'consent_revoked'] as const;
export const EVENT_SOURCES = ['system', 'user', 'vehicle_report', 'delivery_receipt'] as const;
export const CLOCK_MODES = ['real', 'test'] as const;
export const EVIDENCE_STATUSES = ['present', 'stale', 'fetch_failed', 'not_needed'] as const;
export const EVALUATION_OUTCOMES = ['planned', 'waiting', 'not_met', 'skipped'] as const;
export const COMMAND_KINDS = ['approve_or_create_routine', 'update_routine', 'toggle_routine', 'delete_routine', 'execution_command'] as const;
export const TEST_CLOCK_MODES = ['fixed', 'offset'] as const;

const subjectColumns = {
  subjectRef: text('subject_ref').notNull(),
  dataMode: text('data_mode').notNull(),
};
const auditColumns = {
  createdAt: timestamptz('created_at').notNull(),
  updatedAt: timestamptz('updated_at').notNull(),
};

// 루틴 머리. 정의는 routine_version에, 여기에는 현재 버전 번호와 상태만 둡니다.
export const routine = app.table('routine', {
  id: uuid('id').primaryKey(),
  ...subjectColumns,
  vehicleRef: text('vehicle_ref'),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  currentVersion: integer('current_version').notNull(),
  status: text('status').notNull(),
  source: text('source').notNull(),
  proposalRef: text('proposal_ref'),
  proposalVersion: integer('proposal_version'),
  deletedAt: timestamptz('deleted_at'),
  ...auditColumns,
}, (t) => [
  check('routine_data_mode', oneOf('data_mode', DATA_MODES)),
  check('routine_kind', oneOf('kind', ROUTINE_KINDS)),
  check('routine_status', oneOf('status', ROUTINE_STATUSES)),
  check('routine_source', oneOf('source', ROUTINE_SOURCES)),
  check('routine_current_version_positive', sql`"current_version" >= 1`),
  // 같은 제안을 두 번 승인하지 않습니다.
  uniqueIndex('routine_subject_proposal').on(t.subjectRef, t.proposalRef).where(sql`"proposal_ref" is not null`),
  index('routine_subject_status').on(t.subjectRef, t.status),
]);

// 승인된 정의의 버전. 불변이며 수정은 새 버전을 넣고 routine.current_version을 올립니다.
export const routineVersion = app.table('routine_version', {
  routineId: uuid('routine_id').notNull().references(() => routine.id),
  version: integer('version').notNull(),
  target: jsonb('target').notNull(),
  schedule: jsonb('schedule').notNull(),
  conditions: jsonb('conditions'),
  action: jsonb('action').notNull(),
  approvedAt: timestamptz('approved_at').notNull(),
  approvedFrom: text('approved_from'),
  userEdited: boolean('user_edited').notNull(),
  changeNote: text('change_note'),
  commandRef: text('command_ref').notNull(),
}, (t) => [
  primaryKey({ columns: [t.routineId, t.version] }),
  check('routine_version_positive', sql`"version" >= 1`),
  check('routine_version_approved_from', sql`"approved_from" is null or ${oneOf('approved_from', APPROVED_FROM)}`),
]);

// 알림 정책. 줄이 없으면 코드의 기본값(10분 전, 연기 7일, 최대 3회, 재알림 없음)을 씁니다.
export const notificationPolicy = app.table('notification_policy', {
  id: uuid('id').primaryKey(),
  subjectRef: text('subject_ref').notNull(),
  routineId: uuid('routine_id').references(() => routine.id),
  leadTimeS: integer('lead_time_s'),
  snoozeS: integer('snooze_s'),
  maxSnoozes: integer('max_snoozes'),
  repeatIntervalS: integer('repeat_interval_s'),
  maxRepeats: integer('max_repeats'),
  quietHours: jsonb('quiet_hours'),
  ...auditColumns,
}, (t) => [
  unique('notification_policy_subject_routine').on(t.subjectRef, t.routineId).nullsNotDistinct(),
]);

// 실행 건. 루틴 버전과 예정 시각마다 하나이며, 상태는 M4만 바꿉니다.
export const execution = app.table('execution', {
  id: uuid('id').primaryKey(),
  ...subjectColumns,
  vehicleRef: text('vehicle_ref'),
  routineId: uuid('routine_id').notNull(),
  routineVersion: integer('routine_version').notNull(),
  dueAt: timestamptz('due_at').notNull(),
  status: text('status').notNull(),
  cancelReason: text('cancel_reason'),
  attempt: integer('attempt').notNull().default(0),
  evidenceRef: text('evidence_ref'),
  snoozedUntil: timestamptz('snoozed_until'),
  snoozeCount: integer('snooze_count').notNull().default(0),
  expiresAt: timestamptz('expires_at'),
  vehicleActionRef: text('vehicle_action_ref'),
  presentationRef: text('presentation_ref'),
  lastError: text('last_error'),
  cancelRequestedAt: timestamptz('cancel_requested_at'),
  ...auditColumns,
}, (t) => [
  foreignKey({ columns: [t.routineId, t.routineVersion], foreignColumns: [routineVersion.routineId, routineVersion.version], name: 'execution_routine_version_fk' }),
  // 같은 버전·같은 예정 시각의 열린 실행 건은 하나뿐입니다. 취소·종료된 건은 남아 있어도 다시 잡을 수 있습니다(끄고 다시 켜기).
  uniqueIndex('execution_open_routine_version_due').on(t.routineId, t.routineVersion, t.dueAt)
    .where(sql.raw(`"status" in (${OPEN_EXECUTION_STATUSES.map((s) => `'${s}'`).join(', ')})`)),
  check('execution_data_mode', oneOf('data_mode', DATA_MODES)),
  check('execution_status', oneOf('status', EXECUTION_STATUSES)),
  check('execution_cancel_reason', sql`"cancel_reason" is null or ${oneOf('cancel_reason', CANCEL_REASONS)}`),
  check('execution_cancel_reason_only_when_cancelled', sql`"cancel_reason" is null or "status" = 'cancelled'`),
  check('execution_counts_non_negative', sql`"attempt" >= 0 and "snooze_count" >= 0`),
  index('execution_subject_due').on(t.subjectRef, t.dueAt),
  index('execution_status_due').on(t.status, t.dueAt),
]);

// 상태 전이 이력. 화면 타임라인은 이 표를 at 순으로 읽습니다.
export const executionEvent = app.table('execution_event', {
  id: uuid('id').primaryKey(),
  executionId: uuid('execution_id').notNull().references(() => execution.id),
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  source: text('source').notNull(),
  commandRef: text('command_ref'),
  reportRef: text('report_ref'),
  at: timestamptz('at').notNull(),
  receivedAt: timestamptz('received_at').notNull(),
  payload: jsonb('payload'),
}, (t) => [
  check('execution_event_from_status', sql`"from_status" is null or ${oneOf('from_status', EXECUTION_STATUSES)}`),
  check('execution_event_to_status', oneOf('to_status', EXECUTION_STATUSES)),
  check('execution_event_source', oneOf('source', EVENT_SOURCES)),
  index('execution_event_execution_at').on(t.executionId, t.at),
]);

// 판정 기록. "왜 실행 건이 안 생겼는지"를 설명합니다. 1차 시연에서는 비워 둘 수 있습니다.
export const evaluationLog = app.table('evaluation_log', {
  id: uuid('id').primaryKey(),
  routineId: uuid('routine_id').notNull().references(() => routine.id),
  routineVersion: integer('routine_version').notNull(),
  evaluatedAt: timestamptz('evaluated_at').notNull(),
  clockMode: text('clock_mode').notNull(),
  evidenceStatus: text('evidence_status').notNull(),
  outcome: text('outcome').notNull(),
  executionId: uuid('execution_id').references(() => execution.id),
  detail: text('detail'),
}, (t) => [
  check('evaluation_log_clock_mode', oneOf('clock_mode', CLOCK_MODES)),
  check('evaluation_log_evidence_status', oneOf('evidence_status', EVIDENCE_STATUSES)),
  check('evaluation_log_outcome', oneOf('outcome', EVALUATION_OUTCOMES)),
  index('evaluation_log_routine_evaluated').on(t.routineId, t.evaluatedAt),
]);

// 명령 중복 방지. 같은 command_ref에 같은 요청이 다시 오면 저장된 결과를 돌려줍니다.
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
  check('command_receipt_kind', oneOf('kind', COMMAND_KINDS)),
]);

// 발행할 사건. 상태 변경과 같은 트랜잭션에 넣고, 워커가 상대 서비스 API로 재전달합니다.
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

// 시험 시각. data_mode가 test인 프로필에만 적용하며 운영 빌드에는 조작 끝점을 두지 않습니다.
export const testClock = app.table('test_clock', {
  subjectRef: text('subject_ref').primaryKey(),
  mode: text('mode').notNull(),
  fixedAt: timestamptz('fixed_at'),
  offsetS: integer('offset_s'),
  updatedAt: timestamptz('updated_at').notNull(),
}, () => [
  check('test_clock_mode', oneOf('mode', TEST_CLOCK_MODES)),
  check('test_clock_value', sql`("mode" = 'fixed' and "fixed_at" is not null) or ("mode" = 'offset' and "offset_s" is not null)`),
]);
