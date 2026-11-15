// 목업 저장소의 고정 샘플. 서버·차량 연결 없음. 날짜는 오늘 기준으로 만들어 어느 날 열어도 "오늘" 목록이 비지 않는다.
import type { Execution, Place } from './model';

const at = (dayOffset: number, hours: number, minutes: number, seconds = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hours, minutes, seconds, 0);
  return date.toISOString();
};

const office: Place = { poiId: 'TEST-POI-0002', name: '회사', address: '서울특별시 시험구 시험로 2', category: 'OFFICE' };
const home: Place = { poiId: 'TEST-POI-0001', name: '집', address: '서울특별시 시험구 시험로 1', category: 'HOME' };
const gym: Place = { poiId: 'TEST-POI-0003', name: '헬스장', address: '서울특별시 시험구 시험로 3', category: 'OTHER' };
const carwash: Place = { poiId: 'TEST-POI-0005', name: '시험 세차장', address: '서울특별시 시험구 시험로 5', category: 'OTHER' };

const none = { snooze: false, cancel: false, retry: false, confirmNow: false };
const base = { kind: 'movement' as const, action: { type: 'navigate' as const }, attempt: 0, snoozedUntil: null, snoozeCount: 0, cancelReason: null, lastError: null, cancelRequestedAt: null };

// allowed는 목업 저장소가 읽을 때마다 상태와 시각으로 다시 계산한다. 여기 값은 자리만 채운다.
export const sampleExecutions: Execution[] = [
  {
    ...base, id: 'execution-commute-am', routineId: 'routine-commute-am', routineVersion: 1, routineName: '회사까지 길안내', target: office,
    dueAt: at(0, 7, 30), status: 'accepted', expiresAt: at(0, 10, 30), statusChangedAt: at(0, 7, 20, 3), allowed: none,
    timeline: [
      { status: 'planned', at: at(-1, 9, 0), source: 'system' }, { status: 'due', at: at(0, 7, 20), source: 'system' },
      { status: 'requested', at: at(0, 7, 20), source: 'system' }, { status: 'accepted', at: at(0, 7, 20, 3), source: 'vehicle_report' },
    ],
  },
  {
    ...base, id: 'execution-home-pm', routineId: 'routine-commute-pm', routineVersion: 2, routineName: '집까지 길안내', target: home,
    dueAt: at(0, 18, 30), status: 'planned', expiresAt: at(0, 21, 30), statusChangedAt: at(-1, 9, 0), allowed: none,
    timeline: [{ status: 'planned', at: at(-1, 9, 0), source: 'system' }],
  },
  {
    ...base, id: 'execution-carwash', routineId: 'routine-carwash', routineVersion: 1, routineName: '세차 알림', target: carwash,
    action: { type: 'notify', message: '세차한 지 3개월이 지났어요' },
    dueAt: at(0, 10, 0), status: 'due', expiresAt: at(0, 13, 0), statusChangedAt: at(0, 9, 50), allowed: none,
    timeline: [{ status: 'planned', at: at(-30, 10, 0), source: 'system' }, { status: 'due', at: at(0, 9, 50), source: 'system' }],
  },
  {
    ...base, id: 'execution-home-yesterday', routineId: 'routine-commute-pm', routineVersion: 2, routineName: '집까지 길안내', target: home,
    dueAt: at(-1, 18, 30), status: 'succeeded', expiresAt: at(-1, 21, 30), statusChangedAt: at(-1, 19, 4), allowed: none, timeline: null,
  },
  {
    ...base, id: 'execution-office-yesterday', routineId: 'routine-commute-am', routineVersion: 1, routineName: '회사까지 길안내', target: office,
    dueAt: at(-1, 7, 30), status: 'unconfirmed', expiresAt: at(-1, 10, 30), statusChangedAt: at(-1, 10, 30), allowed: none, timeline: null,
  },
  {
    ...base, id: 'execution-gym-failed', routineId: 'routine-gym', routineVersion: 1, routineName: '헬스장까지 길안내', target: gym,
    dueAt: at(-4, 21, 0), status: 'failed', expiresAt: at(-4, 24, 0), statusChangedAt: at(-4, 21, 0, 5), lastError: 'NAV_UNAVAILABLE', allowed: none, timeline: null,
  },
];
