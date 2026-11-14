// API 응답을 화면 모양으로 확인한다. 모양이 다르면 던지고, 클라이언트가 invalid-response로 바꾼다.
// 🚧 interaction-ui에 같은 도우미가 있다. 공통으로 올릴지 진민과 상의.
import type {
  Place, Proposal, ProposalModification, ProposalPlace, ProposalResult, Routine, RoutineAction, RoutineTarget, Schedule,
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

export function decodePlace(value: unknown): Place {
  const v = rec(value, 'place');
  return {
    ...(v.placeId === undefined ? {} : { placeId: str(v.placeId, 'placeId') }),
    poiId: nullableStr(v.poiId, 'poiId'), name: str(v.name, 'name'), address: str(v.address, 'address'),
    category: optional(v.category, (c) => oneOf(c, 'category', ['HOME', 'OFFICE', 'OTHER'] as const)),
    latitude: optional(v.latitude, (n) => num(n, 'latitude')), longitude: optional(v.longitude, (n) => num(n, 'longitude')),
  };
}

function decodeTarget(value: unknown): RoutineTarget {
  const v = rec(value, 'target');
  return 'subject' in v ? { subject: str(v.subject, 'subject') } : decodePlace(v);
}

function decodeSchedule(value: unknown): Schedule {
  const v = rec(value, 'schedule');
  switch (v.type) {
    case 'weekly':
      return { type: 'weekly', days: arr(v.days, 'days', (d) => num(d, 'day')), time: str(v.time, 'time'), tz: str(v.tz, 'tz') };
    case 'interval': {
      const every = rec(v.every, 'every');
      return {
        type: 'interval', every: { months: optional(every.months, (n) => num(n, 'months')), days: optional(every.days, (n) => num(n, 'days')) },
        anchor: str(v.anchor, 'anchor'), time: str(v.time, 'time'), tz: str(v.tz, 'tz'),
      };
    }
    case 'once': return { type: 'once', at: str(v.at, 'at') };
    case 'state': return { type: 'state', when: rec(v.when, 'when') };
    default: throw new TypeError('schedule type is unknown');
  }
}

function decodeAction(value: unknown): RoutineAction {
  const v = rec(value, 'action');
  if (v.type === 'navigate') return { type: 'navigate' };
  if (v.type === 'notify') return { type: 'notify', message: optional(v.message, (m) => str(m, 'message')) };
  throw new TypeError('action type is unknown');
}

export function decodeRoutine(value: unknown): Routine {
  const v = rec(value, 'routine');
  return {
    id: str(v.id, 'id'), name: str(v.name, 'name'), kind: oneOf(v.kind, 'kind', ['movement', 'state'] as const),
    status: oneOf(v.status, 'status', ['active', 'inactive'] as const), source: oneOf(v.source, 'source', ['proposal', 'manual'] as const),
    version: num(v.version, 'version'), target: decodeTarget(v.target), schedule: decodeSchedule(v.schedule), action: decodeAction(v.action),
    nextRunAt: nullableStr(v.nextRunAt, 'nextRunAt'), createdAt: str(v.createdAt, 'createdAt'), updatedAt: str(v.updatedAt, 'updatedAt'),
  };
}

export const decodeRoutineList = (value: unknown): Routine[] => arr(rec(value, 'routine list').items, 'items', decodeRoutine);

export function decodeDeleted(value: unknown): { id: string; deletedAt: string } {
  const v = rec(value, 'deleted routine');
  oneOf(v.status, 'status', ['deleted'] as const);
  return { id: str(v.id, 'id'), deletedAt: str(v.deletedAt, 'deletedAt') };
}

const proposalStatuses = ['proposed', 'approved', 'rejected', 'superseded', 'withdrawn'] as const;

function decodeModification(value: unknown): ProposalModification | null {
  if (value === null) return null;
  const v = rec(value, 'modification');
  return {
    departureLocalTime: optional(v.departureLocalTime, (t) => str(t, 'departureLocalTime')),
    weekdays: optional(v.weekdays, (w) => arr(w, 'weekdays', (d) => num(d, 'weekday'))),
  };
}

function decodeProposalPlace(value: unknown): ProposalPlace {
  const place = rec(value, 'place');
  return {
    placeId: str(place.placeId, 'placeId'), name: nullableStr(place.name, 'place name'),
    registeredCategory: oneOf(place.registeredCategory, 'registeredCategory', ['HOME', 'OFFICE', 'EV_CHARGING_STATION', 'DEFAULT', null] as const),
  };
}

// 출근 제안만 조건·근거까지 읽는다. 장주기·정비는 공통 필드만 읽어 목록이 깨지지 않게 한다(카드 본편은 트랙 A 화면).
// 조정 카드(mode: adjust)는 같은 종류의 제안과 칸이 같고 adjustment 칸이 하나 더 붙는데, 여기서는 읽지 않는다. 한 장이라도 거부하면 탭 전체가 비므로 받기만 한다.
export function decodeProposal(value: unknown): Proposal {
  const v = rec(value, 'proposal');
  const explanation = rec(v.explanation, 'explanation');
  const base = {
    proposalId: str(v.proposalId, 'proposalId'), version: num(v.version, 'version'), status: oneOf(v.status, 'status', proposalStatuses),
    explanation: { text: str(explanation.text, 'explanation text'), source: oneOf(explanation.source, 'explanation source', ['template', 'ai'] as const) },
    includesSynthetic: bool(v.includesSynthetic, 'includesSynthetic'), dataMode: oneOf(v.dataMode, 'dataMode', ['test', 'real'] as const),
    createdAt: str(v.createdAt, 'createdAt'),
  };
  const routineKind = oneOf(v.routineKind, 'routineKind', ['commute', 'accumulation', 'maintenance'] as const);
  if (routineKind !== 'commute') {
    return { ...base, routineKind, mode: oneOf(v.mode, 'mode', ['ask', 'propose', 'adjust'] as const), place: v.place === null ? null : decodeProposalPlace(v.place) };
  }
  const condition = rec(v.condition, 'condition');
  const basis = rec(v.basis, 'basis');
  const count = rec(basis.evidenceCount, 'evidenceCount');
  return {
    ...base, routineKind, mode: oneOf(v.mode, 'mode', ['timed', 'confirm', 'adjust'] as const), place: decodeProposalPlace(v.place),
    condition: {
      weekdays: arr(condition.weekdays, 'weekdays', (d) => num(d, 'weekday')),
      departureLocalTime: nullableStr(condition.departureLocalTime, 'departureLocalTime'), timeZone: str(condition.timeZone, 'timeZone'),
    },
    checkItems: arr(v.checkItems, 'checkItems', (item) => oneOf(item, 'checkItem', ['departure_time', 'weekdays'] as const)),
    basis: {
      registered: bool(basis.registered, 'registered'), observedDays: num(basis.observedDays, 'observedDays'), matchedDays: num(basis.matchedDays, 'matchedDays'),
      windowStart: str(basis.windowStart, 'windowStart'), windowEnd: str(basis.windowEnd, 'windowEnd'),
      confidence: oneOf(basis.confidence, 'confidence', ['frequent', 'sometimes', null] as const),
      evidenceCount: { primary: num(count.primary, 'primary'), supporting: num(count.supporting, 'supporting') },
    },
  };
}

export const decodeProposalList = (value: unknown): Proposal[] => arr(rec(value, 'proposal list').proposals, 'proposals', decodeProposal);

export function decodeProposalResult(value: unknown): ProposalResult {
  const v = rec(value, 'proposal response');
  const approval = v.approval === null ? null : rec(v.approval, 'approval');
  return {
    responseId: str(v.responseId, 'responseId'), proposalId: str(v.proposalId, 'proposalId'), version: num(v.version, 'version'),
    response: oneOf(v.response, 'response', ['approved', 'approved_modified', 'rejected', 'postponed'] as const),
    modification: decodeModification(v.modification ?? null), respondedAt: str(v.respondedAt, 'respondedAt'),
    proposalStatus: oneOf(v.proposalStatus, 'proposalStatus', proposalStatuses),
    approval: approval && {
      state: oneOf(approval.state, 'approval state', ['pending', 'succeeded', 'failed', 'conflict', 'unknown'] as const),
      updatedAt: str(approval.updatedAt, 'approval updatedAt'),
    },
  };
}
