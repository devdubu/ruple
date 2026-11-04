// 목업용 장주기 알림 저장소. 해소·연기 결과를 폰·차량 화면이 같이 본다. 새로고침하면 샘플로 돌아간다.
import { useSyncExternalStore } from 'react';
import { sampleAlerts, type LongCycleAlert } from './sample-data';

export interface Notice { id: number; text: string }
interface AlertState { alerts: LongCycleAlert[]; notice?: Notice }

// 🚧 M4 알림 정책 미정. 목업 기본값: 주기 3개월, 연기는 1주 뒤 다시 알림. 연기가 반복되면 간격을 늘리는 안.
const INTERVAL_MONTHS = 3;
const SNOOZE_DAYS = 7;

let state: AlertState = { alerts: sampleAlerts };
let noticeId = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
const update = (alerts: LongCycleAlert[], text: string) => { state = { alerts, notice: { id: ++noticeId, text } }; emit(); };
const without = (id: string) => state.alerts.filter((alert) => alert.id !== id);
const formatDate = (date: Date) => `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일`;

export function useAlertStore(): AlertState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export const alertActions = {
  // 다녀왔어요: 해소. 사용자가 확인한 방문이라 다음 주기는 오늘부터 다시 센다. 🚧 실제 방문일 입력은 추후.
  resolve(id: string) {
    const next = new Date();
    next.setMonth(next.getMonth() + INTERVAL_MONTHS);
    update(without(id), `다음 알림은 ${formatDate(next)}쯤이에요.`);
  },
  // 다음에: 연기. 해소가 아니므로 방문으로 기록하지 않는다.
  snooze(id: string) {
    update(without(id), `${SNOOZE_DAYS}일 뒤에 다시 알려드려요.`);
  },
  clearNotice(id: number) {
    if (state.notice?.id !== id) return;
    state = { ...state, notice: undefined };
    emit();
  },
  reset() { state = { alerts: sampleAlerts }; emit(); },
};
