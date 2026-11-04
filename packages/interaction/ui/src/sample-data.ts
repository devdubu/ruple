// 목업용 고정 샘플. 서버·차량 연결 없음. 상태 이름은 M4 실행 건 상태 머신 초안을 따른다.
// planned 저장됨 → requested 차량 전달 대기 → accepted 차량 접수 → in_progress 길안내 중 → succeeded 길안내 종료
// 그 밖에 failed 실패, cancelled 취소, unconfirmed 확인 안 됨. 길안내 종료는 도착이 아니다.
export type ExecutionStatus =
  'planned' | 'requested' | 'accepted' | 'in_progress' | 'succeeded' | 'failed' | 'cancelled' | 'unconfirmed';

export interface ExecutionSample {
  id: string;
  routineName: string;
  placeName: string;
  placeAddress: string;
  scheduledAt: string;
  status: ExecutionStatus;
  reportedAt: Partial<Record<ExecutionStatus, string>>;
}

export interface LongCycleAlert {
  id: string;
  title: string;
  placeName: string;
  lastVisitedAt: string;
  intervalLabel: string;
  message: string;
}

export const executionSteps: { status: ExecutionStatus; label: string; description: string }[] = [
  { status: 'requested', label: '차량 전달 대기', description: '차량에 길안내 요청을 보냈어요.' },
  { status: 'accepted', label: '차량 접수', description: '차량 앱이 요청을 받았어요.' },
  { status: 'in_progress', label: '길안내 시작', description: '내비가 안내를 시작했어요.' },
  { status: 'succeeded', label: '길안내 종료', description: '내비가 안내를 종료했어요.' },
];

export const statusLabel: Record<ExecutionStatus, string> = {
  planned: '예정', requested: '차량 전달 대기', accepted: '차량 접수', in_progress: '길안내 중',
  succeeded: '길안내 종료', failed: '실패', cancelled: '취소', unconfirmed: '확인 안 됨',
};

// 진행 중인 건: 차량 보고가 오면 상태가 넘어간다. 타임라인으로 보여준다.
export const activeStatuses: ExecutionStatus[] = ['requested', 'accepted', 'in_progress'];

export const sampleExecution: ExecutionSample = {
  id: 'execution-20261103-am',
  routineName: '회사까지 길안내',
  placeName: '회사',
  placeAddress: '서울특별시 시험구 시험로 2',
  scheduledAt: '2026-11-03T07:30:00+09:00',
  status: 'requested',
  reportedAt: { requested: '2026-11-03T07:30:02+09:00' },
};

// 오늘(2026-11-03 화) 실행 건. 진행 중인 건과 예정 건을 시간순으로.
export const sampleToday: ExecutionSample[] = [
  sampleExecution,
  {
    id: 'execution-20261103-pm', routineName: '집까지 길안내', placeName: '집', placeAddress: '서울특별시 시험구 시험로 1',
    scheduledAt: '2026-11-03T18:30:00+09:00', status: 'planned', reportedAt: {},
  },
];

// 🚧 지난 실행 기록은 11.15 범위에서 생략 가능. 결과만 보여준다.
export const samplePast: ExecutionSample[] = [
  {
    id: 'execution-20261102-pm', routineName: '집까지 길안내', placeName: '집', placeAddress: '서울특별시 시험구 시험로 1',
    scheduledAt: '2026-11-02T18:30:00+09:00', status: 'succeeded', reportedAt: { succeeded: '2026-11-02T19:04:00+09:00' },
  },
  {
    id: 'execution-20261102-am', routineName: '회사까지 길안내', placeName: '회사', placeAddress: '서울특별시 시험구 시험로 2',
    scheduledAt: '2026-11-02T07:30:00+09:00', status: 'unconfirmed', reportedAt: { requested: '2026-11-02T07:30:01+09:00' },
  },
  {
    id: 'execution-20261030-pm', routineName: '헬스장까지 길안내', placeName: '헬스장', placeAddress: '서울특별시 시험구 시험로 3',
    scheduledAt: '2026-10-30T21:00:00+09:00', status: 'failed', reportedAt: { failed: '2026-10-30T21:00:05+09:00' },
  },
];

export const sampleAlerts: LongCycleAlert[] = [{
  id: 'alert-carwash',
  title: '세차한 지 3개월이 지났어요',
  placeName: '시험 세차장',
  lastVisitedAt: '2026-08-01T14:10:00+09:00',
  intervalLabel: '약 3개월마다',
  message: '마지막 방문 기준으로 알려드려요. 차량 동작은 하지 않아요.',
}];

export function nextStatus(status: ExecutionStatus): ExecutionStatus | null {
  const order: ExecutionStatus[] = ['requested', 'accepted', 'in_progress', 'succeeded'];
  const index = order.indexOf(status);
  return index >= 0 && index < order.length - 1 ? order[index + 1] : null;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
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
