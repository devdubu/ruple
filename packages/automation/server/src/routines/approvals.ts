import { nextDueAt } from '../domain/schedule';
import { isValidTimeZone, wallClock } from '../domain/time';
import { RoutineError } from './errors';
import type { CreateRoutineInput } from './service';
import type { PlaceTarget } from './types';

// 트랙 A가 승인된 제안을 루틴으로 등록해 달라는 요청(ApproveOrCreateRoutine). 본문은 트랙 A 초안
// context-routine-approval-request 0.1의 모양을 그대로 받고(계약 초안 automation-routines의 approvalRequest), 여기서 M3 루틴
// 생성 입력으로 바꿉니다. 트랙 A의 판정 세부값(방문 ID, 하루 평균 주행거리 등)은 받지 않습니다.

export const APPROVAL_SCHEMA = 'ruple.context.routine-approval-request/0.1-draft';
export const APPROVAL_ROUTINE_KINDS = ['commute', 'accumulation', 'maintenance'] as const;
export const APPROVAL_MODES = ['timed', 'confirm', 'ask', 'propose'] as const;

export interface ApprovalPlace {
  placeId: string;
  name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  poiId: string | null;
  poiSubId: string | null;
  poiProvider: string | null;
}

export type ApprovalCondition =
  | { kind: 'commute'; weekdays: number[]; departureLocalTime: string; timeZone: string }
  | { kind: 'accumulation'; intervalDays: number; thresholdSource: 'history' | 'user'; lastVisitAt: string; nextDueAt: string; timeZone: string }
  | {
    kind: 'maintenance'; item: 'engine_oil'; baselineAt: string; baselineOdometerKm: number | null; thresholdKm: number; thresholdMonths: number;
    thresholdSource: 'official'; source: string; nextDueAt: string; timeZone: string;
  };

export interface ApprovalRequest {
  schema: typeof APPROVAL_SCHEMA;
  commandRef: string;
  requestedAt: string;
  userId: string;
  vehicleId: string | null;
  dataMode: 'test' | 'real';
  proposal: {
    proposalId: string;
    version: number;
    routineKind: (typeof APPROVAL_ROUTINE_KINDS)[number];
    mode: (typeof APPROVAL_MODES)[number];
    responseId: string;
    response: 'approved' | 'approved_modified';
  };
  place: ApprovalPlace | null;
  condition: ApprovalCondition;
  explanation: string | null;
  includesSynthetic: boolean;
}

/** 등록 결과. 트랙 A는 routineRef·routineVersion을 approved_routine_ref·approved_routine_version에 기록합니다. */
export interface ApprovalResult<Routine> { outcome: 'succeeded'; routineRef: string; routineVersion: number; routine: Routine }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const invalid = (what: string): never => { throw new RoutineError('invalid', what); };

type Rec = Record<string, unknown>;
function record(value: unknown, what: string, keys: readonly string[]): Rec {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(`${what} must be an object`);
  const v = value as Rec;
  for (const key of keys) if (!(key in v)) invalid(`${what}.${key} is required`);
  for (const key of Object.keys(v)) if (!keys.includes(key)) invalid(`${what}.${key} is not part of the request`);
  return v;
}
const str = (value: unknown, what: string, max = 200): string =>
  (typeof value === 'string' && value.length > 0 && value.length <= max ? value : invalid(`${what} must be a string`));
const nullableStr = (value: unknown, what: string, max = 200): string | null => (value === null ? null : str(value, what, max));
const num = (value: unknown, what: string): number => (typeof value === 'number' && Number.isFinite(value) ? value : invalid(`${what} must be a number`));
const nullableNum = (value: unknown, what: string): number | null => (value === null ? null : num(value, what));
const int = (value: unknown, what: string, min: number, max: number): number =>
  (Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : invalid(`${what} must be an integer between ${min} and ${max}`));
const instant = (value: unknown, what: string): string => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : invalid(`${what} must be an instant`));
const uuid = (value: unknown, what: string): string => (typeof value === 'string' && UUID.test(value) ? value : invalid(`${what} must be a UUID`));
function oneOf<T extends string>(value: unknown, what: string, values: readonly T[]): T {
  return (values as readonly unknown[]).includes(value) ? (value as T) : invalid(`${what} is out of range`);
}
const timeZone = (value: unknown, what: string): string => (typeof value === 'string' && isValidTimeZone(value) ? value : invalid(`${what} must be a time zone`));

function parsePlace(value: unknown): ApprovalPlace | null {
  if (value === null) return null;
  const v = record(value, 'place', ['placeId', 'name', 'address', 'latitude', 'longitude', 'poiId', 'poiSubId', 'poiProvider']);
  return {
    placeId: uuid(v.placeId, 'place.placeId'), name: nullableStr(v.name, 'place.name'), address: nullableStr(v.address, 'place.address', 300),
    latitude: nullableNum(v.latitude, 'place.latitude'), longitude: nullableNum(v.longitude, 'place.longitude'),
    poiId: nullableStr(v.poiId, 'place.poiId'), poiSubId: nullableStr(v.poiSubId, 'place.poiSubId'), poiProvider: nullableStr(v.poiProvider, 'place.poiProvider', 100),
  };
}

function parseCondition(value: unknown): ApprovalCondition {
  if (!value || typeof value !== 'object') return invalid('condition must be an object');
  switch ((value as Rec).kind) {
    case 'commute': {
      const v = record(value, 'condition', ['kind', 'weekdays', 'departureLocalTime', 'timeZone']);
      if (!Array.isArray(v.weekdays) || v.weekdays.length === 0 || new Set(v.weekdays).size !== v.weekdays.length) invalid('condition.weekdays must list ISO weekdays');
      const weekdays = (v.weekdays as unknown[]).map((d) => int(d, 'condition.weekdays', 1, 7));
      if (typeof v.departureLocalTime !== 'string' || !LOCAL_TIME.test(v.departureLocalTime)) invalid('condition.departureLocalTime must be HH:MM');
      return { kind: 'commute', weekdays, departureLocalTime: v.departureLocalTime as string, timeZone: timeZone(v.timeZone, 'condition.timeZone') };
    }
    case 'accumulation': {
      const v = record(value, 'condition', ['kind', 'intervalDays', 'thresholdSource', 'lastVisitAt', 'nextDueAt', 'timeZone']);
      return {
        kind: 'accumulation', intervalDays: int(v.intervalDays, 'condition.intervalDays', 1, 366),
        thresholdSource: oneOf(v.thresholdSource, 'condition.thresholdSource', ['history', 'user'] as const),
        lastVisitAt: instant(v.lastVisitAt, 'condition.lastVisitAt'), nextDueAt: instant(v.nextDueAt, 'condition.nextDueAt'),
        timeZone: timeZone(v.timeZone, 'condition.timeZone'),
      };
    }
    case 'maintenance': {
      const v = record(value, 'condition', ['kind', 'item', 'baselineAt', 'baselineOdometerKm', 'thresholdKm', 'thresholdMonths', 'thresholdSource', 'source', 'nextDueAt', 'timeZone']);
      const thresholdKm = num(v.thresholdKm, 'condition.thresholdKm');
      if (thresholdKm <= 0) invalid('condition.thresholdKm must be positive');
      return {
        kind: 'maintenance', item: oneOf(v.item, 'condition.item', ['engine_oil'] as const), baselineAt: instant(v.baselineAt, 'condition.baselineAt'),
        baselineOdometerKm: nullableNum(v.baselineOdometerKm, 'condition.baselineOdometerKm'), thresholdKm,
        thresholdMonths: int(v.thresholdMonths, 'condition.thresholdMonths', 1, 120),
        thresholdSource: oneOf(v.thresholdSource, 'condition.thresholdSource', ['official'] as const), source: str(v.source, 'condition.source'),
        nextDueAt: instant(v.nextDueAt, 'condition.nextDueAt'), timeZone: timeZone(v.timeZone, 'condition.timeZone'),
      };
    }
    default:
      return invalid('condition.kind is out of range');
  }
}

/** 본문 모양과 값 범위를 검사합니다. 어긋나면 RoutineError('invalid')라서 HTTP 계층이 400으로 답합니다. */
export function parseApprovalRequest(value: unknown): ApprovalRequest {
  const v = record(value, 'request', ['schema', 'commandRef', 'requestedAt', 'userId', 'vehicleId', 'dataMode', 'proposal', 'place', 'condition', 'explanation', 'includesSynthetic']);
  const p = record(v.proposal, 'proposal', ['proposalId', 'version', 'routineKind', 'mode', 'responseId', 'response']);
  const request: ApprovalRequest = {
    schema: oneOf(v.schema, 'schema', [APPROVAL_SCHEMA] as const), commandRef: str(v.commandRef, 'commandRef', 128),
    requestedAt: instant(v.requestedAt, 'requestedAt'), userId: str(v.userId, 'userId'), vehicleId: nullableStr(v.vehicleId, 'vehicleId'),
    dataMode: oneOf(v.dataMode, 'dataMode', ['test', 'real'] as const),
    proposal: {
      proposalId: uuid(p.proposalId, 'proposal.proposalId'), version: int(p.version, 'proposal.version', 1, Number.MAX_SAFE_INTEGER),
      routineKind: oneOf(p.routineKind, 'proposal.routineKind', APPROVAL_ROUTINE_KINDS), mode: oneOf(p.mode, 'proposal.mode', APPROVAL_MODES),
      responseId: uuid(p.responseId, 'proposal.responseId'), response: oneOf(p.response, 'proposal.response', ['approved', 'approved_modified'] as const),
    },
    place: parsePlace(v.place), condition: parseCondition(v.condition), explanation: nullableStr(v.explanation, 'explanation', 500),
    includesSynthetic: typeof v.includesSynthetic === 'boolean' ? v.includesSynthetic : invalid('includesSynthetic must be a boolean'),
  };
  if (request.proposal.routineKind !== request.condition.kind) invalid('condition.kind must match proposal.routineKind');
  if (request.condition.kind !== 'maintenance' && !request.place) invalid('place is required for this routine kind');
  return request;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 어떤 순간의 현지 날짜(YYYY-MM-DD)와 시각(HH:MM). interval 일정의 기준점으로 씁니다. */
export function localAnchor(instant: Date, timeZone: string): { anchor: string; time: string } {
  const wall = wallClock(instant, timeZone);
  return { anchor: `${wall.year}-${pad2(wall.month)}-${pad2(wall.day)}`, time: `${pad2(wall.hour)}:${pad2(wall.minute)}` };
}

const SUBJECT_LABELS: Record<ApprovalCondition['kind'] | 'engine_oil', string> = { commute: '출근', accumulation: '방문', maintenance: '정비', engine_oil: '엔진오일' };

function placeTarget(place: ApprovalPlace): PlaceTarget {
  return {
    placeId: place.placeId, poiId: place.poiId, name: place.name ?? place.address ?? '', address: place.address ?? '',
    ...(place.latitude !== null ? { latitude: place.latitude } : {}), ...(place.longitude !== null ? { longitude: place.longitude } : {}),
  };
}

/**
 * 승인 요청을 루틴 생성 입력으로 바꿉니다.
 * - 출근: 이동형·길안내. 요일·출발 시각을 weekly 일정으로. 길안내에는 내비 POI가 필요하므로 poiId 없는 장소는 거부합니다.
 * - 장주기(세차장 등): 이동형·알림. 마지막 방문을 기준으로 intervalDays마다. 트랙 A의 nextDueAt은 "마지막 방문 + 간격"이어야 하며,
 *   우리 계산과 다르면 거부해 두 쪽 규칙이 어긋난 것을 바로 드러냅니다. 그 뒤 기준점은 트랙 A의 기준점 갱신 사건으로 바뀝니다 🚧(수신부 미구현).
 * - 정비(엔진오일): 상태형·알림. 다음 시점은 트랙 A가 km·개월 중 먼저 오는 쪽으로 정하므로 그 값을 once 일정으로 그대로 씁니다.
 */
export function toCreateInput(request: ApprovalRequest): CreateRoutineInput {
  const { condition, place, proposal } = request;
  const base = {
    commandRef: request.commandRef, source: 'proposal' as const, proposalRef: proposal.proposalId, proposalVersion: proposal.version,
    // 🚧 응답한 기기 종류는 본문에 없어 비워 둡니다. 트랙 A와 approvedFrom 추가를 협의
    approvedFrom: null, userEdited: proposal.response === 'approved_modified',
    conditions: { approval: { responseId: proposal.responseId, response: proposal.response, mode: proposal.mode, requestedAt: request.requestedAt, includesSynthetic: request.includesSynthetic, explanation: request.explanation }, condition },
  };
  switch (condition.kind) {
    case 'commute': {
      if (!place!.poiId) invalid('place.poiId is required for navigation');
      return { ...base, kind: 'movement', target: placeTarget(place!), action: { type: 'navigate' }, schedule: { type: 'weekly', days: condition.weekdays, time: condition.departureLocalTime, tz: condition.timeZone } };
    }
    case 'accumulation': {
      const schedule = { type: 'interval' as const, every: { days: condition.intervalDays }, ...localAnchor(new Date(condition.lastVisitAt), condition.timeZone), tz: condition.timeZone };
      const expected = nextDueAt(schedule, new Date(condition.lastVisitAt));
      if (!expected || expected.getTime() !== Date.parse(condition.nextDueAt)) invalid('condition.nextDueAt must equal lastVisitAt plus intervalDays');
      return { ...base, kind: 'movement', target: placeTarget(place!), action: { type: 'notify' }, schedule };
    }
    case 'maintenance':
      return {
        ...base, kind: 'state', target: { subject: condition.item }, action: { type: 'notify' }, schedule: { type: 'once', at: condition.nextDueAt },
        name: `${SUBJECT_LABELS[condition.item]} ${SUBJECT_LABELS.maintenance} 알림`,
      };
  }
}
