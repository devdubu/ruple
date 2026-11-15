// 목업 저장소의 고정 샘플. 서버·차량 연결 없음. 장소 필드는 Share/pleos-sdk NaviHelper 즐겨찾기 모양을 따른다.
import { routineName, type CommuteProposal, type Place, type Routine } from './model';

export const samplePlaces = {
  home: { name: '집', address: '서울특별시 시험구 시험로 1', category: 'HOME', poiId: 'TEST-POI-0001' },
  office: { name: '회사', address: '서울특별시 시험구 시험로 2', category: 'OFFICE', poiId: 'TEST-POI-0002' },
  gym: { name: '헬스장', address: '서울특별시 시험구 시험로 3', category: 'OTHER', poiId: 'TEST-POI-0003' },
} as const satisfies Record<string, Place>;

// 내비 즐겨찾기(집·회사)와 최근 목적지. 찬호 조사 기준으로 폰에서 고를 수 있는 장소 출처는 이 둘뿐이다. 🚧 장소 검색은 범위 밖.
export const savedPlaces: Place[] = [samplePlaces.home, samplePlaces.office];
export const recentPlaces: Place[] = [
  samplePlaces.gym,
  { name: '시험 마트', address: '서울특별시 시험구 시험로 4', category: 'OTHER', poiId: 'TEST-POI-0004' },
  { name: '시험 세차장', address: '서울특별시 시험구 시험로 5', category: 'OTHER', poiId: 'TEST-POI-0005' },
];

export const OFFICE_PLACE_ID = '4a04cf72-c86c-5d9c-af7b-9f574659fead';
// 제안의 등록 장소 ID를 루틴 목적지로 바꾸는 표. 실제로는 트랙 A가 place 테이블에서 채워 루틴을 등록한다. 목업만 쓴다.
export const proposalPlaces: Record<string, Place> = { [OFFICE_PLACE_ID]: samplePlaces.office };

// 트랙 A 제안 계약(context-routine-proposal 초안)의 유효 예시와 같은 모양. 합성 자료라 includesSynthetic·dataMode: test.
export const sampleProposals: CommuteProposal[] = [{
  proposalId: 'f2275c27-efda-5c8a-a960-d531fadf7a7f',
  version: 1,
  routineKind: 'commute',
  mode: 'timed',
  status: 'proposed',
  place: { placeId: OFFICE_PLACE_ID, name: '회사', registeredCategory: 'OFFICE' },
  condition: { weekdays: [1, 2, 3, 4, 5], departureLocalTime: '07:30', timeZone: 'Asia/Seoul' },
  checkItems: ['departure_time', 'weekdays'],
  basis: {
    registered: true, observedDays: 15, matchedDays: 12, windowStart: '2026-10-06T15:00:00.000Z', windowEnd: '2026-11-03T15:00:00.000Z',
    confidence: 'frequent', evidenceCount: { primary: 24, supporting: 0 },
  },
  explanation: { text: '최근 4주 평일 15일 중 12일, 07:30 전후(±30분)에 출발했어요.', source: 'template' },
  includesSynthetic: true,
  dataMode: 'test',
  createdAt: '2026-11-03T15:00:00.000Z',
}];

export const sampleRoutines: Routine[] = [{
  id: 'routine-commute-pm',
  name: routineName(samplePlaces.home),
  kind: 'movement',
  status: 'active',
  source: 'manual',
  version: 1,
  target: samplePlaces.home,
  schedule: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '18:30', tz: 'Asia/Seoul' },
  action: { type: 'navigate' },
  nextRunAt: '2026-11-03T18:30:00+09:00',
  createdAt: '2026-10-20T09:00:00.000Z',
  updatedAt: '2026-10-20T09:00:00.000Z',
}, {
  id: 'routine-gym',
  name: routineName(samplePlaces.gym),
  kind: 'movement',
  status: 'active',
  source: 'manual',
  version: 1,
  target: samplePlaces.gym,
  schedule: { type: 'weekly', days: [1, 3, 5], time: '21:00', tz: 'Asia/Seoul' },
  action: { type: 'navigate' },
  nextRunAt: '2026-11-04T21:00:00+09:00',
  createdAt: '2026-10-21T09:00:00.000Z',
  updatedAt: '2026-10-21T09:00:00.000Z',
}];
