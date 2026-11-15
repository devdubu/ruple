// 토스트 문구 저장소. 같은 문구가 연달아 와도 새 토스트로 뜬다. 🚧 automation-ui와 같다. 공통 토스트가 생기면 그쪽으로 옮긴다.
import { useSyncExternalStore } from 'react';

export interface Notice { id: number; text: string }

let notice: Notice | undefined;
let nextId = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };

export function notify(text: string) {
  notice = { id: ++nextId, text };
  emit();
}
export function clearNotice(id: number) {
  if (notice?.id !== id) return;
  notice = undefined;
  emit();
}
export function useNotice(): Notice | undefined {
  return useSyncExternalStore(subscribe, () => notice, () => notice);
}
