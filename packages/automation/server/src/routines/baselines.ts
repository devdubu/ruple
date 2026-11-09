import { nextDueAt, type Schedule } from '../domain/schedule';
import { isValidTimeZone } from '../domain/time';
import { localAnchor } from './approvals';
import { RoutineError } from './errors';
import type { RoutineVersionRecord } from './types';

// 트랙 A의 기준점 갱신 사건(context-baseline-updated 0.1). 승인된 장주기·정비 루틴의 "마지막 방문"이 바뀌면 트랙 A가 보내고,
// 여기서는 그 값으로 루틴 일정을 새 버전으로 바꿉니다. nextDueAt은 트랙 A가 정한 값을 그대로 쓰고 다시 계산하지 않습니다.

export const BASELINE_SCHEMA = 'ruple.context.baseline-updated/0.1-draft';
export const BASELINE_ITEMS = ['visit', 'engine_oil', 'tire', 'other'] as const;

export interface BaselineUpdate {
  schema: typeof BASELINE_SCHEMA;
  commandRef: string;
  updatedAt: string;
  userId: string;
  dataMode: 'test' | 'real';
  routineRef: string;
  /** 트랙 A는 문자열로 보냅니다. 여기서는 정수로 읽습니다 */
  routineVersion: number;
  item: (typeof BASELINE_ITEMS)[number];
  placeId: string;
  baselineAt: string;
  baselineOdometerKm: number | null;
  thresholdDays: number | null;
  thresholdKm: number | null;
  thresholdSource: 'official' | 'user' | 'history';
  nextDueAt: string | null;
  reason: 'new_visit';
}

export interface BaselineResult<Routine> { outcome: 'applied'; routineRef: string; routineVersion: number; routine: Routine }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEYS = ['schema', 'commandRef', 'updatedAt', 'userId', 'dataMode', 'routineRef', 'routineVersion', 'item', 'placeId', 'baselineAt',
  'baselineOdometerKm', 'thresholdDays', 'thresholdKm', 'thresholdSource', 'nextDueAt', 'reason'] as const;
const invalid = (what: string): never => { throw new RoutineError('invalid', what); };
const str = (value: unknown, what: string, max = 200): string =>
  (typeof value === 'string' && value.length > 0 && value.length <= max ? value : invalid(`${what} must be a string`));
const instant = (value: unknown, what: string): string => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : invalid(`${what} must be an instant`));
function oneOf<T extends string>(value: unknown, what: string, values: readonly T[]): T {
  return (values as readonly unknown[]).includes(value) ? (value as T) : invalid(`${what} is out of range`);
}

export function parseBaselineUpdate(value: unknown): BaselineUpdate {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('event must be an object');
  const v = value as Record<string, unknown>;
  for (const key of KEYS) if (!(key in v)) invalid(`event.${key} is required`);
  for (const key of Object.keys(v)) if (!(KEYS as readonly string[]).includes(key)) invalid(`event.${key} is not part of the event`);
  const version = typeof v.routineVersion === 'string' && /^[1-9]\d{0,8}$/.test(v.routineVersion) ? Number(v.routineVersion) : invalid('routineVersion must be a positive integer string');
  const days = v.thresholdDays === null ? null : Number.isInteger(v.thresholdDays) && (v.thresholdDays as number) >= 1 && (v.thresholdDays as number) <= 366 ? (v.thresholdDays as number) : invalid('thresholdDays must be an integer between 1 and 366');
  const km = v.thresholdKm === null ? null : typeof v.thresholdKm === 'number' && v.thresholdKm > 0 ? v.thresholdKm : invalid('thresholdKm must be positive');
  const odometer = v.baselineOdometerKm === null ? null : typeof v.baselineOdometerKm === 'number' && v.baselineOdometerKm >= 0 ? v.baselineOdometerKm : invalid('baselineOdometerKm must be a number');
  if (days === null && km === null) invalid('thresholdDays or thresholdKm is required');
  return {
    schema: oneOf(v.schema, 'schema', [BASELINE_SCHEMA] as const), commandRef: str(v.commandRef, 'commandRef', 128), updatedAt: instant(v.updatedAt, 'updatedAt'),
    userId: str(v.userId, 'userId'), dataMode: oneOf(v.dataMode, 'dataMode', ['test', 'real'] as const),
    routineRef: typeof v.routineRef === 'string' && UUID.test(v.routineRef) ? v.routineRef : invalid('routineRef must be a routine id'),
    routineVersion: version, item: oneOf(v.item, 'item', BASELINE_ITEMS),
    placeId: typeof v.placeId === 'string' && UUID.test(v.placeId) ? v.placeId : invalid('placeId must be a UUID'),
    baselineAt: instant(v.baselineAt, 'baselineAt'), baselineOdometerKm: odometer, thresholdDays: days, thresholdKm: km,
    thresholdSource: oneOf(v.thresholdSource, 'thresholdSource', ['official', 'user', 'history'] as const),
    nextDueAt: v.nextDueAt === null ? null : instant(v.nextDueAt, 'nextDueAt'), reason: oneOf(v.reason, 'reason', ['new_visit'] as const),
  };
}

/**
 * 사건이 가리키는 루틴 버전에 맞는 새 일정.
 * - 방문 간격(visit): 새 기준 방문의 현지 날짜·시각부터 thresholdDays마다. nextDueAt은 "기준 방문 + 간격"이어야 하며 다르면 거부.
 * - 정비(engine_oil): nextDueAt을 그대로 once 일정으로. 계산할 수 없다고 왔으면(null) 시각 일정 없이 둡니다(다음 예정 없음).
 * 대상이 맞지 않으면(다른 장소, 다른 항목) state_conflict. 타이어·기타는 1차 범위 밖(invalid).
 */
export function baselineSchedule(current: RoutineVersionRecord, event: BaselineUpdate): Schedule {
  const target = current.target;
  if (event.item === 'visit') {
    if (!('poiId' in target) || target.placeId !== event.placeId) throw new RoutineError('state_conflict', 'routine is for another place');
    if (event.thresholdDays === null) throw new RoutineError('invalid', 'thresholdDays is required for visit routines');
    const tz = current.schedule.type === 'interval' || current.schedule.type === 'weekly' ? current.schedule.tz : 'Asia/Seoul';
    if (!isValidTimeZone(tz)) throw new RoutineError('invalid', 'time zone');
    const schedule: Schedule = { type: 'interval', every: { days: event.thresholdDays }, ...localAnchor(new Date(event.baselineAt), tz), tz };
    if (event.nextDueAt !== null) {
      const expected = nextDueAt(schedule, new Date(event.baselineAt));
      if (!expected || expected.getTime() !== Date.parse(event.nextDueAt)) throw new RoutineError('invalid', 'nextDueAt must equal baselineAt plus thresholdDays');
    }
    return schedule;
  }
  if (event.item === 'engine_oil') {
    if ('poiId' in target || target.subject !== 'engine_oil') throw new RoutineError('state_conflict', 'routine is for another item');
    return event.nextDueAt === null
      ? { type: 'state', when: { item: event.item, baselineAt: event.baselineAt } }
      : { type: 'once', at: event.nextDueAt };
  }
  throw new RoutineError('invalid', `item ${event.item} is not supported yet`);
}
