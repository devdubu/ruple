// 화면이 쓰는 실행 건 모양. contracts/drafts/automation-executions 초안을 따른다. 저장소가 mock이든 API든 화면은 이 모양만 본다.

// planned 예정 → due 판정 대상 → requested 차량 전달 대기 → accepted 차량 접수 → in_progress 길안내 중 → succeeded 길안내 종료
// 그 밖에 snoozed 연기, failed 실패, unconfirmed 확인 안 됨, cancelled 취소, expired 만료. 길안내 종료는 도착이 아니다.
export type ExecutionStatus =
  'planned' | 'due' | 'snoozed' | 'requested' | 'accepted' | 'in_progress' | 'succeeded' | 'failed' | 'unconfirmed' | 'cancelled' | 'expired';

/** 목적지 사본. placeId는 트랙 A 장소 ID(제안에서 온 장소만), poiId는 내비 POI(모르면 null, 알림 루틴만). */
export interface Place { placeId?: string; poiId: string | null; name: string; address: string; category?: 'HOME' | 'OFFICE' | 'OTHER'; latitude?: number; longitude?: number }
export type ExecutionTarget = Place | { subject: string };
export const isPlace = (target: ExecutionTarget): target is Place => 'poiId' in target;
export type ExecutionAction = { type: 'navigate' } | { type: 'notify'; message?: string };

export interface TimelineEntry { status: ExecutionStatus; at: string; source: 'system' | 'user' | 'vehicle_report' | 'delivery_receipt' }

/** 지금 이 사용자가 누를 수 있는 명령. 화면은 false인 버튼을 숨기고, 서버는 요청 때 다시 검사한다. */
export interface AllowedCommands { snooze: boolean; cancel: boolean; retry: boolean; confirmNow: boolean }

export interface Execution {
  id: string;
  routineId: string;
  routineVersion: number;
  /** 실행 당시 루틴 이름. 루틴을 지워도 남는다 */
  routineName: string;
  kind: 'movement' | 'state';
  action: ExecutionAction;
  target: ExecutionTarget;
  dueAt: string;
  status: ExecutionStatus;
  attempt: number;
  snoozedUntil: string | null;
  snoozeCount: number;
  expiresAt: string | null;
  cancelReason: string | null;
  lastError: string | null;
  /** 차량에 취소 요청을 보낸 시각. 값이 있으면 취소 요청 중이고 차량 보고가 와야 취소된다 */
  cancelRequestedAt: string | null;
  statusChangedAt: string;
  allowed: AllowedCommands;
  /** 전이 이력. 지난 실행 목록에서는 null */
  timeline: TimelineEntry[] | null;
}

export interface ExecutionPage { items: Execution[]; nextCursor: string | null }
export type ExecutionCommand = 'snooze' | 'confirm-now' | 'cancel' | 'retry';

// interaction-api(contracts/drafts/interaction-dispatch)가 차량·기기 화면에 주는 모양. 실행 건 상태는 M4가 정하고, 여기는 전달 사실과 보고만 있다.
export type VehicleActionStatus = 'received' | 'sent' | 'accepted' | 'in_progress' | 'succeeded' | 'failed' | 'cancelled' | 'unconfirmed';
/** 차량이 가져간 길안내 작업. 처음 가져가는 순간 서버가 sent로 표시한다. */
export interface VehicleAction {
  id: string;
  executionRef: string;
  status: VehicleActionStatus;
  routineName: string;
  dueAt: string;
  expiresAt: string;
  target: Place;
  /** 차량이 가져간 뒤 폰 등에서 취소를 요청한 시각. 값이 있으면 차량 화면이 cancelled를 보고해 취소를 확정한다. */
  cancelRequestedAt: string | null;
}
/** 기기에 온 알림. 처음 가져간 기기에 전달 기록이 남고(delivered) M4에는 전달됨으로 보고된다. */
export interface Presentation {
  id: string;
  executionRef: string;
  message: string | null;
  routineName: string | null;
  dueAt: string;
  status: 'pending' | 'delivered';
}

export const statusLabel: Record<ExecutionStatus, string> = {
  // due는 판정이 끝나 다음 판정 주기(최대 1분)에 차량으로 보낼 건이다. 같은 차량의 다른 길안내가 끝날 때까지 기다릴 수도 있어 "예정"과 구분한다.
  planned: '예정', due: '요청 준비 중', snoozed: '미룸', requested: '차량 전달 대기', accepted: '차량 접수', in_progress: '길안내 중',
  succeeded: '길안내 종료', failed: '실패', unconfirmed: '확인 안 됨', cancelled: '취소', expired: '지남',
};

/**
 * 알림형 건은 차량 동작이 없다. 전달 대기 → 전달됨(열린 상태) → 연기·확인·지남으로 읽는다. 길안내 건은 statusLabel 그대로.
 * 차량에 요청한 뒤 취소를 눌러 둔 건은 차량이 확인할 때까지 "취소 요청 중". 상태는 아직 그대로다.
 */
export function statusText(execution: Pick<Execution, 'status' | 'action' | 'cancelRequestedAt'>): string {
  if (execution.cancelRequestedAt && activeStatuses.includes(execution.status)) return '취소 요청 중';
  if (execution.action.type !== 'notify') return statusLabel[execution.status];
  switch (execution.status) {
    case 'due': return '알림 준비 중';
    case 'requested': return '알림 전달 대기';
    case 'accepted': return '알림 전달됨';
    case 'succeeded': return '확인됨';
    case 'failed': return '전달 실패';
    default: return statusLabel[execution.status];
  }
}

/**
 * 상태를 그림으로 먼저 읽히게 하는 묶음. 화면은 묶음마다 아이콘과 색을 하나씩 쓴다.
 * waiting 기다림(시계) · moving 차량·기기에 간 뒤(길안내·알림) · done 끝남 · stopped 취소·지남 · problem 실패·확인 안 됨 · paused 미룸.
 * 취소 요청 중인 건은 아직 상태가 그대로여도 멈춘 쪽으로 보인다(statusText와 같은 규칙).
 */
export type StatusTone = 'waiting' | 'moving' | 'done' | 'stopped' | 'problem' | 'paused';
export function statusTone(execution: Pick<Execution, 'status' | 'cancelRequestedAt'>): StatusTone {
  if (execution.cancelRequestedAt && activeStatuses.includes(execution.status)) return 'stopped';
  switch (execution.status) {
    case 'planned': case 'due': return 'waiting';
    case 'requested': case 'accepted': case 'in_progress': return 'moving';
    case 'succeeded': return 'done';
    case 'snoozed': return 'paused';
    case 'failed': case 'unconfirmed': return 'problem';
    case 'cancelled': case 'expired': return 'stopped';
  }
}

/** "~로/~으로". 받침이 없거나 ㄹ 받침이면 "로", 그 밖의 받침은 "으로". 한글로 끝나지 않으면(영문·숫자) 둘 다 적는다. */
export function withRo(word: string): string {
  const last = word.trim().at(-1);
  const code = last ? last.charCodeAt(0) - 0xac00 : -1;
  if (code < 0 || code > 11171) return `${word}(으)로`;
  const final = code % 28;
  return final === 0 || final === 8 ? `${word}로` : `${word}으로`;
}

/** 차량에 요청한 뒤 끝나기 전. 차량 보고가 오면 상태가 넘어간다. */
export const activeStatuses: readonly ExecutionStatus[] = ['requested', 'accepted', 'in_progress'];
export const terminalStatuses: readonly ExecutionStatus[] = ['succeeded', 'failed', 'unconfirmed', 'cancelled', 'expired'];
export const isActive = (execution: Execution) => activeStatuses.includes(execution.status);
export const isTerminal = (execution: Execution) => terminalStatuses.includes(execution.status);
/** 차량에 보여줄 길안내 건: 차량 전달 대기부터 안내 중까지. */
export const isGuidancePrompt = (execution: Execution) => execution.action.type === 'navigate' && isActive(execution);
/** 장주기 알림처럼 차량 동작 없이 알리는 건. 때가 됐고(due 이후) 아직 끝나지 않은 것만 알림 카드로 보인다. 미룬 건은 다시 때가 될 때까지 숨긴다. */
export const isOpenAlert = (execution: Execution) => execution.action.type === 'notify'
  && (execution.status === 'due' || activeStatuses.includes(execution.status));

export const executionSteps: { status: ExecutionStatus; label: string; description: string }[] = [
  { status: 'requested', label: '차량 전달 대기', description: '차량에 길안내 요청을 보냈어요.' },
  { status: 'accepted', label: '차량 접수', description: '차량 앱이 요청을 받았어요.' },
  { status: 'in_progress', label: '길안내 시작', description: '내비가 안내를 시작했어요.' },
  { status: 'succeeded', label: '길안내 종료', description: '내비가 안내를 종료했어요.' },
];

/** 상태별 마지막 전이 시각. 타임라인 표시용 */
export function reportedAt(execution: Execution): Partial<Record<ExecutionStatus, string>> {
  const result: Partial<Record<ExecutionStatus, string>> = {};
  for (const entry of execution.timeline ?? []) result[entry.status] = entry.at;
  return result;
}

export const placeName = (execution: Execution) => (isPlace(execution.target) ? execution.target.name || execution.target.address : execution.target.subject);
export const placeAddress = (execution: Execution) => (isPlace(execution.target) ? execution.target.address : '');
export const alertTitle = (execution: Execution) => (execution.action.type === 'notify' && execution.action.message) || execution.routineName;

const pad2 = (n: number) => String(n).padStart(2, '0');
export function formatTime(iso: string): string {
  const date = new Date(iso);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
export function formatDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일`;
}
const dayLabels = ['일', '월', '화', '수', '목', '금', '토'];
export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getMonth() + 1}월 ${date.getDate()}일 (${dayLabels[date.getDay()]})`;
}
export const formatDateTime = (iso: string) => `${formatShortDate(iso)} ${formatTime(iso)}`;

/** 화면 시간대. 오늘 목록의 "오늘"을 정한다. 🚧 사용자 설정이 생기면 그쪽을 따른다 */
export function screenTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul'; } catch { return 'Asia/Seoul'; }
}

/** UUID v4. randomUUID가 없는 로컬 HTTP 화면에서도 돈다. 🚧 automation-ui와 같은 도우미. 공통으로 올릴지 진민과 상의 */
export function randomId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export const newCommandRef = (device: 'phone' | 'car') => `${device}-${randomId()}`;
