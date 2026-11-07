// 시각 다루기. 업무 시각은 항상 주입한 시계로 정하고, 벽시계 계산은 schedule의 시간대로 합니다.
// @ruple/platform의 Clock과 같은 모양입니다. 서버 패키지는 CommonJS로 빌드하므로 여기서 다시 선언합니다.
export interface Clock { now(): Date }

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export interface WallClock {
  year: number; month: number; day: number; hour: number; minute: number; second: number;
  /** 0(일)~6(토) */
  weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', weekday: 'short',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    } catch {
      throw new Error(`Unknown time zone: ${timeZone}`);
    }
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export function isValidTimeZone(timeZone: string): boolean {
  try { formatterFor(timeZone); return true; } catch { return false; }
}

/** 어떤 순간이 그 시간대에서 몇 년 몇 월 몇 일 몇 시인지. */
export function wallClock(instant: Date, timeZone: string): WallClock {
  const parts: Record<string, string> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) parts[part.type] = part.value;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday),
  };
}

export interface WallTime { year: number; month: number; day: number; hour: number; minute: number }

/** 그 시간대의 벽시계 시각이 가리키는 순간. 서머타임 전환으로 없는 시각이면 가장 가까운 뒤 순간을 돌려줍니다. */
export function instantOf(wall: WallTime, timeZone: string): Date {
  const wanted = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, 0, 0);
  let guess = wanted;
  let previous = guess;
  for (let i = 0; i < 4; i += 1) {
    const seen = wallClock(new Date(guess), timeZone);
    const seenAsUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second, 0);
    if (seenAsUtc === wanted) return new Date(guess);
    previous = guess;
    guess += wanted - seenAsUtc;
  }
  // 수렴하지 않으면 그 벽시계 시각이 없는 날(서머타임 시작)입니다. 두 후보 중 뒤 순간을 씁니다.
  return new Date(Math.max(guess, previous));
}

/** 달력 날짜에 일수를 더합니다. 시간대와 무관한 순수 날짜 계산입니다. */
export function addDays(date: { year: number; month: number; day: number }, days: number) {
  const moved = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

/** 달력 날짜에 달수를 더합니다. 그 달에 없는 날이면 말일로 맞춥니다(1월 31일 + 1개월 = 2월 28/29일). */
export function addMonths(date: { year: number; month: number; day: number }, months: number) {
  const first = new Date(Date.UTC(date.year, date.month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return { year: first.getUTCFullYear(), month: first.getUTCMonth() + 1, day: Math.min(date.day, lastDay) };
}

export function parseClockTime(time: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) throw new Error(`Invalid clock time: ${time}`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function parseCalendarDate(date: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Invalid calendar date: ${date}`);
  const parsed = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const check = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  if (check.getUTCMonth() + 1 !== parsed.month || check.getUTCDate() !== parsed.day) throw new Error(`Invalid calendar date: ${date}`);
  return parsed;
}

/** 어떤 순간이 속한 현지 하루의 [시작, 다음 날 시작) 구간. 화면의 "오늘" 목록 범위입니다. */
export function dayWindow(instant: Date, timeZone: string): { start: Date; end: Date } {
  const today = wallClock(instant, timeZone);
  const start = instantOf({ year: today.year, month: today.month, day: today.day, hour: 0, minute: 0 }, timeZone);
  const next = addDays(today, 1);
  const end = instantOf({ year: next.year, month: next.month, day: next.day, hour: 0, minute: 0 }, timeZone);
  return { start, end };
}
