import { addDays, addMonths, instantOf, isValidTimeZone, parseCalendarDate, parseClockTime, wallClock } from './time';

// routine_version.schedule의 모양과 다음 예정 시각 계산. 저장 규칙 문서의 "schedule 표현"을 따릅니다.

/** days는 ISO 요일(1=월 … 7=일). 트랙 A 제안 계약과 같은 표기입니다. */
export interface WeeklySchedule { type: 'weekly'; days: number[]; time: string; tz: string }
export interface IntervalSchedule {
  type: 'interval';
  every: { months?: number; days?: number };
  /** 마지막 방문·완료 날짜(YYYY-MM-DD). 다음 예정은 이 날짜에 every를 더한 날입니다. */
  anchor: string;
  time: string;
  tz: string;
}
export interface OnceSchedule { type: 'once'; at: string }
/** 시간이 아니라 차량 상태로 판정합니다. 다음 예정 시각이 없습니다. 🚧 조건 종류는 트랙 A 계약 확정 후 */
export interface StateSchedule { type: 'state'; when: Record<string, unknown> }
export type Schedule = WeeklySchedule | IntervalSchedule | OnceSchedule | StateSchedule;

/** wallClock의 요일(0=일 … 6=토)을 ISO 요일(1=월 … 7=일)로 바꿉니다. */
const isoWeekday = (sundayFirst: number) => (sundayFirst === 0 ? 7 : sundayFirst);

export function validateSchedule(value: unknown): Schedule {
  if (!value || typeof value !== 'object') throw new Error('Schedule must be an object');
  const schedule = value as Partial<Schedule> & { type?: unknown };
  switch (schedule.type) {
    case 'weekly': {
      const s = schedule as Partial<WeeklySchedule>;
      if (!Array.isArray(s.days) || s.days.length === 0 || s.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
        throw new Error('Weekly schedule needs ISO weekdays between 1 and 7');
      }
      if (typeof s.time !== 'string' || typeof s.tz !== 'string' || !isValidTimeZone(s.tz)) throw new Error('Weekly schedule needs time and tz');
      parseClockTime(s.time);
      return { type: 'weekly', days: [...new Set(s.days)].sort(), time: s.time, tz: s.tz };
    }
    case 'interval': {
      const s = schedule as Partial<IntervalSchedule>;
      const months = s.every?.months ?? 0;
      const days = s.every?.days ?? 0;
      if (!Number.isInteger(months) || !Number.isInteger(days) || months < 0 || days < 0 || months + days === 0) {
        throw new Error('Interval schedule needs a positive every.months or every.days');
      }
      if (typeof s.anchor !== 'string' || typeof s.time !== 'string' || typeof s.tz !== 'string' || !isValidTimeZone(s.tz)) {
        throw new Error('Interval schedule needs anchor, time and tz');
      }
      parseCalendarDate(s.anchor); parseClockTime(s.time);
      return { type: 'interval', every: { ...(months ? { months } : {}), ...(days ? { days } : {}) }, anchor: s.anchor, time: s.time, tz: s.tz };
    }
    case 'once': {
      const s = schedule as Partial<OnceSchedule>;
      if (typeof s.at !== 'string' || Number.isNaN(Date.parse(s.at))) throw new Error('Once schedule needs an ISO instant');
      return { type: 'once', at: s.at };
    }
    case 'state': {
      const s = schedule as Partial<StateSchedule>;
      if (!s.when || typeof s.when !== 'object') throw new Error('State schedule needs a when condition');
      return { type: 'state', when: s.when };
    }
    default:
      throw new Error('Unknown schedule type');
  }
}

/**
 * after 이후(미포함)에서 일정에 맞는 첫 예정 시각. 시간이 아닌 일정(state)이나 더 남은 회차가 없는 일정은 null입니다.
 * 벽시계 시간은 schedule.tz로 해석합니다. 서버의 시간대나 전역 Date 설정에 기대지 않습니다.
 */
export function nextDueAt(schedule: Schedule, after: Date): Date | null {
  switch (schedule.type) {
    case 'weekly': {
      const { hour, minute } = parseClockTime(schedule.time);
      const today = wallClock(after, schedule.tz);
      for (let offset = 0; offset <= 7; offset += 1) {
        const date = addDays(today, offset);
        if (!schedule.days.includes(isoWeekday((today.weekday + offset) % 7))) continue;
        const candidate = instantOf({ ...date, hour, minute }, schedule.tz);
        if (candidate.getTime() > after.getTime()) return candidate;
      }
      return null;
    }
    case 'interval': {
      const { hour, minute } = parseClockTime(schedule.time);
      let date = parseCalendarDate(schedule.anchor);
      // anchor는 마지막 방문·완료 날짜이므로 그 날 자체는 예정이 아닙니다. 한 주기 뒤부터 봅니다.
      for (let step = 0; step < 10000; step += 1) {
        date = addMonths(date, schedule.every.months ?? 0);
        date = addDays(date, schedule.every.days ?? 0);
        const candidate = instantOf({ ...date, hour, minute }, schedule.tz);
        if (candidate.getTime() > after.getTime()) return candidate;
      }
      return null;
    }
    case 'once': {
      const at = new Date(schedule.at);
      return at.getTime() > after.getTime() ? at : null;
    }
    case 'state':
      return null;
  }
}

/**
 * 회차 키. 한 루틴은 일정 시간대의 하루에 회차 하나만 가집니다. 매주·주기 일정은 그 날짜(YYYY-MM-DD)가 키이고,
 * 시간대가 없는 once 일정은 예정 순간 자체가 키입니다.
 */
export function occurrenceKey(schedule: Schedule, instant: Date): string {
  if (schedule.type === 'weekly' || schedule.type === 'interval') {
    const { year, month, day } = wallClock(instant, schedule.tz);
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return instant.toISOString();
}

/** after 이후 첫 예정 시각 가운데 이미 쓴 회차(taken)를 건너뛴 시각. 남은 회차가 없으면 null입니다. */
export function nextFreeDueAt(schedule: Schedule, after: Date, taken: ReadonlySet<string>): Date | null {
  let candidate = nextDueAt(schedule, after);
  for (let guard = 0; candidate && guard < 1000; guard += 1) {
    if (!taken.has(occurrenceKey(schedule, candidate))) return candidate;
    candidate = nextDueAt(schedule, candidate);
  }
  return null;
}
