// 목업용 고정 샘플. 서버·차량 연결 없음. 장소 필드는 Share/pleos-sdk NaviHelper 즐겨찾기 모양을 따른다.
// formatPlace·routineName은 함수 선언이라 아래 샘플보다 뒤에 있어도 호출할 수 있다.
export interface SamplePlace { name: string; address: string; category: 'HOME' | 'OFFICE' | 'OTHER'; poiId: string }
export interface SampleSchedule { days: number[]; time: string }

export interface RoutineProposal {
  id: string;
  place: SamplePlace;
  schedule: SampleSchedule;
  evidence: { observedCount: number; observedWeeks: number; typicalDeparture: string };
}

export interface Routine {
  id: string;
  name: string;
  place: SamplePlace;
  schedule: SampleSchedule;
  version: number;
  status: 'active' | 'inactive';
  nextRunAt: string;
  source: 'proposal' | 'manual';
}

export const samplePlaces = {
  home: { name: '집', address: '서울특별시 시험구 시험로 1', category: 'HOME', poiId: 'TEST-POI-0001' },
  office: { name: '회사', address: '서울특별시 시험구 시험로 2', category: 'OFFICE', poiId: 'TEST-POI-0002' },
  gym: { name: '헬스장', address: '서울특별시 시험구 시험로 3', category: 'OTHER', poiId: 'TEST-POI-0003' },
} as const satisfies Record<string, SamplePlace>;

// 내비 즐겨찾기(집·회사)와 최근 목적지. 찬호 조사 기준으로 폰에서 고를 수 있는 장소 출처는 이 둘뿐이다. 🚧 장소 검색은 범위 밖.
export const savedPlaces: SamplePlace[] = [samplePlaces.home, samplePlaces.office];
export const recentPlaces: SamplePlace[] = [
  samplePlaces.gym,
  { name: '시험 마트', address: '서울특별시 시험구 시험로 4', category: 'OTHER', poiId: 'TEST-POI-0004' },
  { name: '시험 세차장', address: '서울특별시 시험구 시험로 5', category: 'OTHER', poiId: 'TEST-POI-0005' },
];

export const sampleProposals: RoutineProposal[] = [{
  id: 'proposal-commute-am',
  place: samplePlaces.office,
  schedule: { days: [1, 2, 3, 4, 5], time: '07:30' },
  evidence: { observedCount: 12, observedWeeks: 3, typicalDeparture: '07:25~07:40' },
}];

export const sampleRoutines: Routine[] = [{
  id: 'routine-commute-pm',
  name: routineName(samplePlaces.home),
  place: samplePlaces.home,
  schedule: { days: [1, 2, 3, 4, 5], time: '18:30' },
  version: 1,
  status: 'active',
  nextRunAt: '2026-11-03T18:30:00+09:00',
  source: 'manual',
}, {
  id: 'routine-gym',
  name: routineName(samplePlaces.gym),
  place: samplePlaces.gym,
  schedule: { days: [1, 3, 5], time: '21:00' },
  version: 1,
  status: 'active',
  nextRunAt: '2026-11-04T21:00:00+09:00',
  source: 'manual',
}];

export const dayLabels = ['일', '월', '화', '수', '목', '금', '토'];
export function formatSchedule({ days, time }: SampleSchedule): string {
  const weekdays = [1, 2, 3, 4, 5];
  const label = weekdays.every((d) => days.includes(d)) && days.length === 5 ? '평일'
    : days.length === 7 ? '매일' : days.map((d) => dayLabels[d]).join('·');
  return `${label} ${time}`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return `${date.getMonth() + 1}월 ${date.getDate()}일 (${dayLabels[date.getDay()]}) ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// 🚧 루틴 이름 규칙은 계약 미정. 기본값은 "{장소명}까지 길안내", 내비가 이름 없이 준 장소만 주소를 쓴다. 사용자가 바꿀 수 있다.
export function routineName(place: SamplePlace): string {
  return `${place.name.trim() || place.address}까지 길안내`;
}

// 집·회사처럼 이름을 붙여 저장한 장소만 이름으로 표시하고, 나머지는 주소로 표시한다.
export function formatPlace(place: SamplePlace): string {
  return place.category === 'OTHER' ? place.address : place.name;
}
