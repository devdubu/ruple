// Korean public holidays (관공서의 공휴일에 관한 규정), with substitute holidays and the 2026-06-03 local election day.
// Written by hand from the lunar dates and the substitute rule (2026-11-12). 노동절 and 제헌절 became public holidays
// from 2026 (관공서의 공휴일에 관한 규정 개정, 국무회의 2026-04-28, in force 2026-05-01; checked in news reports).
// 🚧 Not yet checked against the official list (한국천문연구원 특일 정보 API, data.go.kr 15012690). 2027 onwards is not
// listed.
export const KOREAN_PUBLIC_HOLIDAYS: ReadonlySet<string> = new Set([
  '2026-01-01',
  '2026-02-16', '2026-02-17', '2026-02-18', // 설날
  '2026-03-01', '2026-03-02', // 삼일절 (일요일) and its substitute
  '2026-05-01', // 노동절
  '2026-05-05', // 어린이날
  '2026-05-24', '2026-05-25', // 부처님오신날 (일요일) and its substitute
  '2026-06-03', // 전국동시지방선거
  '2026-06-06', // 현충일 (토요일, no substitute)
  '2026-07-17', // 제헌절
  '2026-08-15', '2026-08-17', // 광복절 (토요일) and its substitute
  '2026-09-24', '2026-09-25', '2026-09-26', // 추석
  '2026-10-03', '2026-10-05', // 개천절 (토요일) and its substitute
  '2026-10-09', // 한글날
  '2026-12-25',
]);

/** True for a Seoul calendar date (YYYY-MM-DD) that is a public holiday. */
export const isPublicHoliday = (date: string, holidays: ReadonlySet<string> = KOREAN_PUBLIC_HOLIDAYS) => holidays.has(date);
