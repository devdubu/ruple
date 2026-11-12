// API 응답을 화면 모양으로 확인한다. 모양이 다르면 던지고, 클라이언트가 invalid-response로 바꾼다.
// 🚧 automation-ui에 같은 도우미가 있다. 공통으로 올릴지 진민과 상의.
import type {
  Execution, ExecutionAction, ExecutionPage, ExecutionStatus, ExecutionTarget, Presentation, TimelineEntry, VehicleAction, VehicleActionStatus,
} from './model';

type Rec = Record<string, unknown>;
export function rec(value: unknown, what: string): Rec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError(`${what} must be an object`);
  return value as Rec;
}
export function str(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new TypeError(`${what} must be a string`);
  return value;
}
export const nullableStr = (value: unknown, what: string): string | null => (value === null ? null : str(value, what));
export function num(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${what} must be a number`);
  return value;
}
export function bool(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') throw new TypeError(`${what} must be a boolean`);
  return value;
}
export function arr<T>(value: unknown, what: string, item: (entry: unknown, index: number) => T): T[] {
  if (!Array.isArray(value)) throw new TypeError(`${what} must be an array`);
  return value.map(item);
}
export function oneOf<T extends string | null>(value: unknown, what: string, values: readonly T[]): T {
  if (!(values as readonly unknown[]).includes(value)) throw new TypeError(`${what} is out of range`);
  return value as T;
}
const optional = <T>(value: unknown, read: (v: unknown) => T): T | undefined => (value === undefined ? undefined : read(value));

const statuses: readonly ExecutionStatus[] = ['planned', 'due', 'snoozed', 'requested', 'accepted', 'in_progress', 'succeeded', 'failed', 'unconfirmed', 'cancelled', 'expired'];

function decodeTarget(value: unknown): ExecutionTarget {
  const v = rec(value, 'target');
  if ('subject' in v) return { subject: str(v.subject, 'subject') };
  return {
    ...(v.placeId === undefined ? {} : { placeId: str(v.placeId, 'placeId') }),
    poiId: nullableStr(v.poiId, 'poiId'), name: str(v.name, 'name'), address: str(v.address, 'address'),
    category: optional(v.category, (c) => oneOf(c, 'category', ['HOME', 'OFFICE', 'OTHER'] as const)),
    latitude: optional(v.latitude, (n) => num(n, 'latitude')), longitude: optional(v.longitude, (n) => num(n, 'longitude')),
  };
}

function decodeAction(value: unknown): ExecutionAction {
  const v = rec(value, 'action');
  if (v.type === 'navigate') return { type: 'navigate' };
  if (v.type === 'notify') return { type: 'notify', message: optional(v.message, (m) => str(m, 'message')) };
  throw new TypeError('action type is unknown');
}

function decodeTimelineEntry(value: unknown): TimelineEntry {
  const v = rec(value, 'timeline entry');
  return { status: oneOf(v.status, 'status', statuses), at: str(v.at, 'at'), source: oneOf(v.source, 'source', ['system', 'user', 'vehicle_report', 'delivery_receipt'] as const) };
}

export function decodeExecution(value: unknown): Execution {
  const v = rec(value, 'execution');
  const allowed = rec(v.allowed, 'allowed');
  return {
    id: str(v.id, 'id'), routineId: str(v.routineId, 'routineId'), routineVersion: num(v.routineVersion, 'routineVersion'),
    routineName: str(v.routineName, 'routineName'), kind: oneOf(v.kind, 'kind', ['movement', 'state'] as const),
    action: decodeAction(v.action), target: decodeTarget(v.target), dueAt: str(v.dueAt, 'dueAt'), status: oneOf(v.status, 'status', statuses),
    attempt: num(v.attempt, 'attempt'), snoozedUntil: nullableStr(v.snoozedUntil, 'snoozedUntil'), snoozeCount: num(v.snoozeCount, 'snoozeCount'),
    expiresAt: nullableStr(v.expiresAt, 'expiresAt'), cancelReason: nullableStr(v.cancelReason, 'cancelReason'), lastError: nullableStr(v.lastError, 'lastError'),
    // 0.2.0 서버는 이 필드가 없다. 없으면 취소 요청 중이 아닌 것으로 읽는다.
    cancelRequestedAt: nullableStr(v.cancelRequestedAt ?? null, 'cancelRequestedAt'), statusChangedAt: str(v.statusChangedAt, 'statusChangedAt'),
    allowed: { snooze: bool(allowed.snooze, 'snooze'), cancel: bool(allowed.cancel, 'cancel'), retry: bool(allowed.retry, 'retry'), confirmNow: bool(allowed.confirmNow, 'confirmNow') },
    timeline: v.timeline === null ? null : arr(v.timeline, 'timeline', decodeTimelineEntry),
  };
}

export const decodeTodayList = (value: unknown): Execution[] => arr(rec(value, 'today list').items, 'items', decodeExecution);

export function decodePastPage(value: unknown): ExecutionPage {
  const v = rec(value, 'past page');
  return { items: arr(v.items, 'items', decodeExecution), nextCursor: nullableStr(v.nextCursor, 'nextCursor') };
}

// interaction-api 응답(contracts/drafts/interaction-dispatch). 화면이 쓰는 필드만 읽고 나머지는 지나친다.
const actionStatuses: readonly VehicleActionStatus[] = ['received', 'sent', 'accepted', 'in_progress', 'succeeded', 'failed', 'cancelled', 'unconfirmed'];

export function decodeVehicleAction(value: unknown): VehicleAction {
  const v = rec(value, 'vehicle action');
  const target = decodeTarget(v.target);
  if (!('poiId' in target)) throw new TypeError('vehicle action target must be a place');
  return {
    id: str(v.id, 'id'), executionRef: str(v.executionRef, 'executionRef'), status: oneOf(v.status, 'status', actionStatuses),
    routineName: str(v.routineName, 'routineName'), dueAt: str(v.dueAt, 'dueAt'), expiresAt: str(v.expiresAt, 'expiresAt'), target,
    cancelRequestedAt: nullableStr(v.cancelRequestedAt ?? null, 'cancelRequestedAt'),
  };
}
export const decodeVehicleActionList = (value: unknown): VehicleAction[] => arr(rec(value, 'vehicle action list').items, 'items', decodeVehicleAction);

export function decodePresentation(value: unknown): Presentation {
  const v = rec(value, 'presentation');
  return {
    id: str(v.id, 'id'), executionRef: str(v.executionRef, 'executionRef'), message: nullableStr(v.message, 'message'),
    routineName: nullableStr(v.routineName, 'routineName'), dueAt: str(v.dueAt, 'dueAt'), status: oneOf(v.status, 'status', ['pending', 'delivered'] as const),
  };
}
export const decodePresentationList = (value: unknown): Presentation[] => arr(rec(value, 'presentation list').items, 'items', decodePresentation);
