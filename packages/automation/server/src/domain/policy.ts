// 알림 정책. notification_policy 줄이 없거나 열이 비면 이 기본값을 씁니다. 🚧 트랙 B가 정한 값이며 바꿀 수 있습니다.

export interface NotificationPolicy {
  /** 예정 시각 몇 초 전부터 판정·알림을 시작하는지 */
  leadTimeS: number;
  /** "다음에"의 연기 간격(초) */
  snoozeS: number;
  /** 최대 연기 횟수 */
  maxSnoozes: number;
  /** 응답 없을 때 재알림 간격(초). null이면 재알림 없음 */
  repeatIntervalS: number | null;
  maxRepeats: number;
  quietHours: unknown | null;
}

export const DEFAULT_POLICY: NotificationPolicy = {
  leadTimeS: 10 * 60,
  snoozeS: 7 * 24 * 60 * 60,
  maxSnoozes: 3,
  repeatIntervalS: null,
  maxRepeats: 0,
  quietHours: null,
};

/** 저장된 정책 줄(열이 비어 있을 수 있음)에 기본값을 채웁니다. */
export function resolvePolicy(stored?: Partial<Record<keyof NotificationPolicy, number | unknown | null>> | null): NotificationPolicy {
  const pick = (key: 'leadTimeS' | 'snoozeS' | 'maxSnoozes' | 'maxRepeats') => {
    const value = stored?.[key];
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : DEFAULT_POLICY[key];
  };
  const repeat = stored?.repeatIntervalS;
  return {
    leadTimeS: pick('leadTimeS'),
    snoozeS: pick('snoozeS'),
    maxSnoozes: pick('maxSnoozes'),
    repeatIntervalS: typeof repeat === 'number' && repeat > 0 ? repeat : DEFAULT_POLICY.repeatIntervalS,
    maxRepeats: pick('maxRepeats'),
    quietHours: stored?.quietHours ?? null,
  };
}
