// 화면이 쓰는 루틴·제안 모양. 루틴은 contracts/drafts/automation-routines, 제안은 트랙 A의 context-routine-proposal 초안을 따른다.
// 저장소가 mock이든 API든 화면은 이 모양만 본다.

export interface Place {
  /** 트랙 A 장소 ID. 제안에서 온 장소만 */
  placeId?: string;
  /** 내비 POI. 트랙 A가 모르면 null(알림 루틴만) */
  poiId: string | null;
  name: string;
  address: string;
  category?: 'HOME' | 'OFFICE' | 'OTHER';
  latitude?: number;
  longitude?: number;
}
export interface StateTarget { subject: string }
export type RoutineTarget = Place | StateTarget;
export const isPlace = (target: RoutineTarget): target is Place => 'poiId' in target;
/** 목록 key·선택 비교용. 트랙 A 장소 ID, 내비 POI, 이름+주소 순으로 쓴다. */
export const placeKey = (place: Place) => place.placeId ?? place.poiId ?? `${place.name}|${place.address}`;

/** days는 ISO 요일(1=월 … 7=일). 서버·트랙 A 제안과 같은 표기. */
export interface WeeklySchedule { type: 'weekly'; days: number[]; time: string; tz: string }
export interface IntervalSchedule { type: 'interval'; every: { months?: number; days?: number }; anchor: string; time: string; tz: string }
export interface OnceSchedule { type: 'once'; at: string }
export interface StateSchedule { type: 'state'; when: Record<string, unknown> }
export type Schedule = WeeklySchedule | IntervalSchedule | OnceSchedule | StateSchedule;

export type RoutineAction = { type: 'navigate' } | { type: 'notify'; message?: string };

export interface Routine {
  id: string;
  name: string;
  kind: 'movement' | 'state';
  status: 'active' | 'inactive';
  source: 'proposal' | 'manual';
  version: number;
  target: RoutineTarget;
  schedule: Schedule;
  action: RoutineAction;
  /** 다음 예정 시각(UTC ISO). 꺼져 있거나 남은 회차가 없으면 null */
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 추가·수정 폼의 입력. 폰 화면이 만들 수 있는 루틴은 주간 반복 이동형뿐이다. 🚧 상태형·주기형 입력 화면은 범위 밖 */
export interface RoutineDraft { name: string; place: Place; days: number[]; time: string }
export const isEditable = (routine: Routine): boolean => routine.kind === 'movement' && routine.schedule.type === 'weekly' && isPlace(routine.target);

// 트랙 A 제안(context-routine-proposal 0.2). 장소에 주소·poiId가 없고(등록 장소 ID만), 승인 결과의 루틴 등록은 트랙 A가 서버 간 호출로 한다.
// 제안 카드 본편은 트랙 A(M2) 화면 소유. 이 패키지의 제안 탭은 트랙 B 단독 실행용 임시 대역이라 출근 제안만 응답하고,
// 장주기·정비 제안은 목록이 깨지지 않게 설명만 보여준다.
export type ProposalStatus = 'proposed' | 'approved' | 'rejected' | 'superseded' | 'withdrawn';
export type RegisteredCategory = 'HOME' | 'OFFICE' | 'EV_CHARGING_STATION' | 'DEFAULT' | null;
export interface ProposalPlace { placeId: string; name: string | null; registeredCategory: RegisteredCategory }
interface ProposalBase {
  proposalId: string;
  version: number;
  status: ProposalStatus;
  explanation: { text: string; source: 'template' | 'ai' };
  includesSynthetic: boolean;
  dataMode: 'test' | 'real';
  createdAt: string;
}
/** 장주기(세차장 등)·정비(엔진오일) 제안. 조건·근거 모양은 종류마다 달라 이 화면에서는 읽지 않는다. */
export interface OtherProposal extends ProposalBase {
  routineKind: 'accumulation' | 'maintenance';
  /** ask: 간격을 묻는 카드. propose: 기록·공식 기준으로 챙길지 묻는 제안. adjust: 승인된 루틴을 바꾸자는 조정 카드(바꿀 내용은 트랙 A 화면이 보여 줌) */
  mode: 'ask' | 'propose' | 'adjust';
  place: ProposalPlace | null;
}
export interface CommuteProposal extends ProposalBase {
  routineKind: 'commute';
  /** timed: 시각까지 제안. confirm: 등록 장소만 있어 사용자가 시각을 정해야 함. adjust: 승인된 루틴을 바꾸자는 조정 카드(바꿀 내용은 트랙 A 화면이 보여 줌) */
  mode: 'timed' | 'confirm' | 'adjust';
  place: ProposalPlace;
  condition: { weekdays: number[]; departureLocalTime: string | null; timeZone: string };
  checkItems: ('departure_time' | 'weekdays')[];
  basis: {
    registered: boolean; observedDays: number; matchedDays: number; windowStart: string; windowEnd: string;
    confidence: 'frequent' | 'sometimes' | null; evidenceCount: { primary: number; supporting: number };
  };
}
export type Proposal = CommuteProposal | OtherProposal;
export const isCommuteProposal = (proposal: Proposal): proposal is CommuteProposal => proposal.routineKind === 'commute';
export type ProposalResponseKind = 'approved' | 'approved_modified' | 'rejected' | 'postponed';
export interface ProposalModification { departureLocalTime?: string; weekdays?: number[] }
export interface ProposalResult {
  responseId: string;
  proposalId: string;
  version: number;
  response: ProposalResponseKind;
  modification: ProposalModification | null;
  respondedAt: string;
  proposalStatus: ProposalStatus;
  /** 승인 뒤 트랙 B 루틴 등록 상태. pending이면 아직 루틴 목록에 없을 수 있다. 거절·나중에는 null */
  approval: { state: 'pending' | 'succeeded' | 'failed' | 'conflict' | 'unknown'; updatedAt: string } | null;
}

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
/** ISO 요일 번호로 찾는 라벨. 0은 쓰지 않는다. */
export const dayLabels = ['', '월', '화', '수', '목', '금', '토', '일'] as const;
export const isoWeekday = (date: Date): number => (date.getDay() === 0 ? 7 : date.getDay());

export function formatDays(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const key = sorted.join(',');
  if (sorted.length === 7) return '매일';
  if (key === '1,2,3,4,5') return '평일';
  if (key === '6,7') return '주말';
  return sorted.map((day) => dayLabels[day] ?? '?').join('·');
}

export function repeatLabel(schedule: Schedule): string {
  switch (schedule.type) {
    case 'weekly': return formatDays(schedule.days);
    case 'interval': return schedule.every.months ? `${schedule.every.months}개월마다` : schedule.every.days ? `${schedule.every.days}일마다` : '주기적으로';
    case 'once': return '한 번';
    case 'state': return '차량 상태 조건';
  }
}

export function scheduleTime(schedule: Schedule): string | null {
  if (schedule.type === 'weekly' || schedule.type === 'interval') return schedule.time;
  if (schedule.type === 'once') { const at = new Date(schedule.at); return `${pad2(at.getHours())}:${pad2(at.getMinutes())}`; }
  return null;
}

export function formatSchedule(schedule: Schedule): string {
  const time = scheduleTime(schedule);
  return time ? `${repeatLabel(schedule)} ${time}` : repeatLabel(schedule);
}

/**
 * 루틴 단위의 반복 표시. 추천에서 온 장주기 방문·정비 알림은 일정이 once지만, 트랙 A가 새 방문·정비를 받으면
 * 다음 날짜로 다시 잡는다(요청 B1·B2). "한 번"으로 보이면 사용자가 고른 주기(예: 4주)가 사라진 것처럼 읽혀서 구분한다.
 * 🚧 고른 주기 자체(intervalDays)는 루틴 응답에 없다. 보이려면 automation-routines 계약에 조건을 싣는 변경이 필요하다.
 */
export function routineRepeatLabel(routine: Pick<Routine, 'schedule' | 'source' | 'kind' | 'action'>): string {
  if (routine.schedule.type === 'once' && routine.source === 'proposal' && routine.action.type === 'notify') {
    return routine.kind === 'state' ? '정비 주기에 맞춰' : '방문 주기에 맞춰';
  }
  return repeatLabel(routine.schedule);
}

export function formatRoutineSchedule(routine: Pick<Routine, 'schedule' | 'source' | 'kind' | 'action'>): string {
  const time = scheduleTime(routine.schedule);
  return time ? `${routineRepeatLabel(routine)} ${time}` : routineRepeatLabel(routine);
}

/** 홈 "다음 이동"에 올릴 루틴. 켜진 길안내 루틴 가운데 다음 예정이 가장 가까운 것. 알림 루틴(장주기·정비)은 이동이 아니라 뺀다. */
export function nextGuidance(routines: readonly Routine[]): Routine | undefined {
  return routines.filter((routine) => routine.status === 'active' && routine.action.type === 'navigate' && routine.nextRunAt)
    .sort((a, b) => new Date(a.nextRunAt as string).getTime() - new Date(b.nextRunAt as string).getTime())[0];
}

export const pad2 = (n: number) => String(n).padStart(2, '0');
/** 올해가 아니면 연도를 앞에 붙인다. 정비 알림처럼 몇 달 뒤 날짜가 올해 날짜로 읽히지 않게 한다. */
export function formatDateTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const year = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}년 `;
  return `${year}${date.getMonth() + 1}월 ${date.getDate()}일 (${dayLabels[isoWeekday(date)]}) ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** 다음 실행 날짜만 짧게. 오늘·내일은 말로, 그 밖은 날짜로 쓴다. 시각은 카드가 루틴 시각으로 크게 따로 보인다. */
export function formatRelativeDay(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const dayStart = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((dayStart(date) - dayStart(now)) / 86_400_000);
  if (days === 0) return '오늘';
  if (days === 1) return '내일';
  const year = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}년 `;
  return `${year}${date.getMonth() + 1}월 ${date.getDate()}일 (${dayLabels[isoWeekday(date)]})`;
}

// 🚧 루틴 이름 규칙은 계약 미정. 기본값은 "{장소명}까지 길안내", 내비가 이름 없이 준 장소만 주소를 쓴다. 사용자가 바꿀 수 있다.
export function routineName(place: Place): string {
  return `${place.name.trim() || place.address}까지 길안내`;
}

// 상태형 대상 코드의 화면 이름. 서버의 승인 이름표(approvals.ts SUBJECT_LABELS)와 계약 초안에 나오는 코드를 따른다.
const stateSubjectLabels: Record<string, string> = { engine_oil: '엔진오일', tire: '타이어', washer_fluid_low: '워셔액', brake_pedal: '브레이크' };

// 집·회사처럼 이름을 붙여 저장한 장소만 이름으로 표시하고, 나머지는 주소로 표시한다.
// 상태형은 대상 코드(engine_oil 등)를 그대로 보이지 않고 이름표로 바꾼다. 모르는 코드는 일반 문구로 둔다.
export function formatTarget(target: RoutineTarget): string {
  if (!isPlace(target)) return stateSubjectLabels[target.subject] ?? '차량 점검 항목';
  return target.category === 'HOME' || target.category === 'OFFICE' ? target.name : target.address || target.name;
}

const categoryNames: Record<Exclude<RegisteredCategory, null>, string> = { HOME: '집', OFFICE: '회사', EV_CHARGING_STATION: '충전소', DEFAULT: '등록 장소' };
export function proposalPlaceName(place: ProposalPlace | null): string {
  return place?.name?.trim() || (place?.registeredCategory ? categoryNames[place.registeredCategory] : '장소');
}
export const proposalRoutineName = (proposal: CommuteProposal) => `${proposalPlaceName(proposal.place)}까지 길안내`;
/** 장주기·정비 제안의 제목. 본문 카드는 트랙 A 화면이 맡으므로 종류만 알린다. */
export const otherProposalTitle = (proposal: OtherProposal) =>
  (proposal.routineKind === 'maintenance' ? '엔진오일 정비 알림' : `${proposalPlaceName(proposal.place)} 방문 알림`);

/** 관측 구간을 주 단위로. 근거 한 줄에 쓴다. */
export function basisLabel(basis: CommuteProposal['basis']): string {
  if (!basis.observedDays) return basis.registered ? '등록한 장소 기준' : '관측 기록 없음';
  const weeks = Math.max(1, Math.round((Date.parse(basis.windowEnd) - Date.parse(basis.windowStart)) / 604800000));
  return `최근 ${weeks}주, ${basis.observedDays}일 중 ${basis.matchedDays}일 일치`;
}

/** 화면 시간대. 🚧 사용자 설정이 생기면 그쪽을 따른다. 브라우저가 못 주면 Asia/Seoul */
export function screenTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul'; } catch { return 'Asia/Seoul'; }
}

/** UUID v4. randomUUID가 없는 로컬 HTTP 화면에서도 돈다. */
export function randomId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
/** 명령 중복 방지 키. 누를 때마다 새로 만든다. 🚧 같은 누름의 네트워크 재시도에서 키를 재사용하는 처리는 미정 */
export const newCommandRef = (device: 'phone' | 'car') => `${device}-${randomId()}`;

/** after 이후(미포함)에서 일정에 맞는 첫 실행 시각. 목업 저장소가 쓴다. 서버는 tz 기준으로 따로 계산한다. */
export function nextRun(days: readonly number[], time: string, after = new Date()): string {
  const [hours, minutes] = time.split(':').map(Number);
  const next = new Date(after);
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= after.getTime()) next.setDate(next.getDate() + 1);
  for (let i = 0; i < 7 && !days.includes(isoWeekday(next)); i += 1) next.setDate(next.getDate() + 1);
  return next.toISOString();
}
