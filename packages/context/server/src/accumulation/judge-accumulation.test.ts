import { describe, expect, it } from 'vitest';
import { explain } from './accumulation-store';
import {
  bundleVisits, dailyDistance, judgeAccumulation, judgeLongCycle, type AccumulationDecision, type AccumulationInput, type MaintenanceDecision,
  type PlaceInput, type VisitInput,
} from './judge-accumulation';

const now = new Date('2026-11-02T00:00:00+09:00');
const at = (date: string, hhmm = '14:00') => new Date(`${date}T${hhmm}:00+09:00`);
const place = (extra: Partial<PlaceInput> = {}): PlaceInput => ({
  placeId: 'p1', name: '합성 세차장', category: null, sensitive: false, learningExcluded: false,
  registered: false, registeredSlot: null, ...extra,
});
let n = 0;
const visit = (date: string, hhmm?: string, placeId = 'p1'): VisitInput =>
  ({ visitId: `v${n++}`, placeId, arrivedAt: at(date, hhmm), departedAt: null, synthetic: true });

describe('long-cycle visits (D6)', () => {
  const s2 = ['2026-04-18', '2026-05-24', '2026-06-27', '2026-08-01'];

  it('S2: 4 steady visits about 5 weeks apart → propose with my record (A1)', () => {
    const d = judgeLongCycle(place(), s2.map((day) => visit(day)))!;
    expect(d).toMatchObject({ mode: 'propose', thresholdSource: 'history', recordedIntervalDays: 35, visitCount: 4,
      intervalsDays: [36, 34, 35] });
    expect(d.nextDueAt?.toISOString()).toBe(at('2026-09-05').toISOString());
    expect(explain(d, now)).toBe(
      '합성 세차장에 보통 5주쯤마다 오셨어요(내 기록 기준 4회). 마지막 방문은 8월 1일이에요. 이 간격으로 챙겨 드릴까요?');
  });

  it('unregistered: nothing at 1–2 visits, ask with the record at 3 steady visits', () => {
    expect(judgeLongCycle(place(), s2.slice(0, 2).map((day) => visit(day)))).toBeNull();
    const d = judgeLongCycle(place(), s2.slice(0, 3).map((day) => visit(day)))!;
    expect(d).toMatchObject({ mode: 'ask', recordedIntervalDays: 35 });
    expect(explain(d, now)).toBe('합성 세차장에 5주쯤마다 오셨어요(기록 3회). 이 간격으로 챙겨 드릴까요?');
  });

  it('unregistered 3 visits with uneven intervals → nothing', () => {
    expect(judgeLongCycle(place(), ['2026-04-01', '2026-04-20', '2026-06-30'].map((d) => visit(d)))).toBeNull();
  });

  it('S3: registered place, one visit → ask how often', () => {
    const d = judgeLongCycle(place({ name: '합성 단골 마트', registered: true, registeredSlot: 'DEFAULT' }),
      [visit('2026-10-17', '11:00')])!;
    expect(d).toMatchObject({ mode: 'ask', recordedIntervalDays: null });
    expect(explain(d, now)).toBe('합성 단골 마트, 마지막 방문은 10월 17일이에요. 챙겨 드릴까요? 얼마마다 가시는지 골라 주세요.');
  });

  it('visits within 3 days count as one', () => {
    expect(bundleVisits([visit('2026-05-01'), visit('2026-05-03'), visit('2026-06-05')])).toHaveLength(2);
  });

  it('allows one off interval when there are 4 or more', () => {
    const days = ['2026-01-03', '2026-02-07', '2026-03-14', '2026-05-30', '2026-07-04'];
    expect(judgeLongCycle(place(), days.map((d) => visit(d)))?.mode).toBe('propose');
  });

  it('lets one interval stray only a little early or up to about one skipped visit late', () => {
    // Every 35 days, then one stray before the last visit: 22 days (0.63) and 77 days (2.2) still propose.
    const after = (gaps: number[]) => gaps.reduce((days, gap) => [...days, new Date(Date.parse(days[days.length - 1]) + gap * 86_400_000)
      .toISOString().slice(0, 10)], ['2026-01-03']);
    const mode = (gaps: number[]) => judgeLongCycle(place(), after(gaps).map((d) => visit(d)))?.mode;
    expect(mode([35, 35, 35, 22])).toBe('propose');
    expect(mode([35, 35, 35, 77])).toBe('propose');
    // 5 days (0.14) or 85 days (2.4) is not how this habit strays: ask instead.
    expect(mode([35, 35, 35, 5])).toBe('ask');
    expect(mode([35, 35, 35, 85])).toBe('ask');
  });

  it('leaves out home, office, sensitive, excluded and maintenance places, and thresholds outside 14–365 days', () => {
    const visits = s2.map((day) => visit(day));
    for (const extra of [{ category: 'home' }, { registeredSlot: 'OFFICE' as const, registered: true },
      { sensitive: true }, { learningExcluded: true }, { category: 'maintenance' }]) {
      expect(judgeLongCycle(place(extra), visits)).toBeNull();
    }
    const weekly = ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22'].map((d) => visit(d));
    expect(judgeLongCycle(place(), weekly)).toBeNull();
  });
});

describe('long-cycle visits that are not clearly a routine', () => {
  const series = (placeId: string, gaps: number[], start = '2026-01-05') => {
    let time = at(start).getTime();
    return [{ ...visit(start, undefined, placeId) }, ...gaps.map((gap) => {
      time += gap * 86_400_000;
      return { ...visit(start, undefined, placeId), arrivedAt: new Date(time) };
    })];
  };
  const judge = (places: ReturnType<typeof place>[], visits: VisitInput[]) => judgeAccumulation({ now: at('2026-11-01'), places, visits, answers: [], odometer: [] }) as AccumulationDecision[];

  it('asks with the recorded interval when most intervals agree but too many stray to be sure', () => {
    const [d] = judge([place({ placeId: 'wash' })], series('wash', [35, 36, 55, 34, 60, 33]));
    expect(d).toMatchObject({ mode: 'ask', recordedIntervalDays: 36, nextDueAt: null });
  });

  it('stays quiet when the intervals agree on nothing', () => {
    expect(judge([place({ placeId: 'mart' })], series('mart', [5, 80, 20, 45, 12, 70]))).toEqual([]);
  });

  it('proposes nothing from a place that only looks steady among many visited in turn', () => {
    const scattered = Array.from({ length: 8 }, (_, i) => `client${i}`);
    const places = [...scattered, 'lucky'].map((placeId) => place({ placeId }));
    const visits = [...scattered.flatMap((id) => series(id, [5, 80, 20, 45])), ...series('lucky', [30, 31, 29, 30])];
    expect(judge(places, visits)).toEqual([]);
  });

  it('still proposes for someone with a few places, one of them steady', () => {
    const places = ['a', 'b', 'steady'].map((placeId) => place({ placeId }));
    const visits = [...series('a', [5, 80, 20, 45]), ...series('b', [9, 60, 15, 44]), ...series('steady', [30, 31, 29, 30])];
    expect(judge(places, visits).map((d) => [d.placeId, d.mode])).toEqual([['steady', 'propose']]);
  });

  it('keeps asking about a registered place among many visited in turn', () => {
    const scattered = Array.from({ length: 8 }, (_, i) => `client${i}`);
    const places = [...scattered.map((placeId) => place({ placeId })), place({ placeId: 'mine', registered: true })];
    const decisions = judge(places, [...scattered.flatMap((id) => series(id, [5, 80, 20, 45])), visit('2026-10-01', undefined, 'mine')]);
    expect(decisions.map((d) => d.placeId)).toEqual(['mine']);
  });
});

describe('maintenance (D12)', () => {
  const shop = place({ placeId: 'shop', name: '합성 정비소', category: 'maintenance' });
  const shopVisit: VisitInput = { visitId: 'sv', placeId: 'shop', arrivedAt: at('2026-05-09', '10:20'),
    departedAt: at('2026-05-09', '11:30'), synthetic: true };
  const odometer = [
    ['2026-05-09', '10:20', 31_840.5], ['2026-06-09', '08:10', 33_120.2], ['2026-07-09', '08:05', 34_410.8],
    ['2026-08-09', '08:12', 35_690.0], ['2026-09-09', '08:03', 36_980.4], ['2026-10-09', '08:07', 38_250.7],
    ['2026-10-31', '18:40', 39_140.3],
  ].map(([d, t, km], i) => ({ evidenceId: `o${i}`, at: at(d as string, t as string), km: km as number, synthetic: true }));
  const input = (item: 'engine_oil' | 'tire'): AccumulationInput => ({
    now, places: [shop], visits: [shopVisit], odometer,
    answers: [{ evidenceId: 'ans', visitId: 'sv', item, synthetic: true }],
  });

  it('S4: engine oil answer → propose at once with the official threshold, whichever comes first (A2, A3)', () => {
    const [d] = judgeAccumulation(input('engine_oil')) as MaintenanceDecision[];
    expect(d).toMatchObject({ routineKind: 'maintenance', mode: 'propose', thresholdKm: 15_000, thresholdMonths: 12,
      thresholdSource: 'official' });
    expect(d.baselineOdometer?.km).toBe(31_840.5);
    expect(Math.round(d.kmSinceBaseline!)).toBe(7_300);
    // 12 months (2027-05-09) comes before 15,000 km at about 40 km a day.
    expect(d.nextDueAt.toISOString()).toBe(at('2027-05-09', '10:20').toISOString());
    expect(d.dueByKmAt!.getTime()).toBeGreaterThan(d.dueByTimeAt.getTime());
    expect(explain(d, now)).toBe('지난 정비(5월 9일, 31,840km) 뒤 7,300km를 달렸어요. '
      + '기준(15,000km/12개월 중 먼저 오는 쪽)으로 보면 다음 엔진오일 교체는 2027년 5월쯤이에요. 챙겨 드릴까요? '
      + '출처: 현대자동차 취급설명서 일반 조건');
  });

  it('counts distance only on the car that was serviced', () => {
    const cars = (rows: typeof odometer, vehicleRef: string) => rows.map((r) => ({ ...r, vehicleRef }));
    const other = [{ evidenceId: 'x', at: at('2026-10-31', '19:00'), km: 90_000, synthetic: true, vehicleRef: 'car-b' }];
    const [d] = judgeAccumulation({
      ...input('engine_oil'), visits: [{ ...shopVisit, vehicleRef: 'car-a' }], odometer: [...cars(odometer, 'car-a'), ...other],
    }) as MaintenanceDecision[];
    expect(Math.round(d.kmSinceBaseline!)).toBe(7_300);
    expect(d.latestOdometer?.km).toBe(39_140.3);
  });

  it('no proposal for other items in the 1st prototype, and no long-cycle card for the shop', () => {
    expect(judgeAccumulation(input('tire'))).toEqual([]);
  });

  it('daily distance uses the last 28 days (A4), or the whole history when fewer than 2 readings', () => {
    const recent = dailyDistance(odometer, now)!;
    expect(recent.evidenceIds).toEqual(['o5', 'o6']);
    expect(recent.kmPerDay).toBeCloseTo(889.6 / ((at('2026-10-31', '18:40').getTime() - at('2026-10-09', '08:07').getTime()) / 86_400_000), 5);
    const sparse = dailyDistance(odometer.slice(0, 5), now)!;
    expect(sparse.evidenceIds).toEqual(['o0', 'o4']);
  });
});

describe('review fixes: judgment uses only what happened before now', () => {
  it('maintenance ignores a later visit, answer and odometer reading (review #4)', () => {
    const shop: PlaceInput = { placeId: 'shop', name: '합성 정비소', category: 'maintenance', sensitive: false,
      learningExcluded: false, registered: false, registeredSlot: null };
    const first: VisitInput = { visitId: 'v-first', placeId: 'shop', arrivedAt: at('2026-05-09', '10:20'),
      departedAt: at('2026-05-09', '11:30'), synthetic: true };
    const later: VisitInput = { visitId: 'v-later', placeId: 'shop', arrivedAt: at('2026-11-10', '10:00'),
      departedAt: at('2026-11-10', '11:00'), synthetic: true };
    const [d] = judgeAccumulation({
      now, places: [shop], visits: [first, later],
      answers: [{ evidenceId: 'a1', visitId: 'v-first', item: 'engine_oil', synthetic: true },
        { evidenceId: 'a2', visitId: 'v-later', item: 'engine_oil', synthetic: true }],
      odometer: [{ evidenceId: 'o1', at: at('2026-05-09', '10:20'), km: 31_840.5, synthetic: true },
        { evidenceId: 'o2', at: at('2026-10-31', '18:40'), km: 39_140.3, synthetic: true },
        { evidenceId: 'o3', at: at('2026-11-10', '10:00'), km: 39_520, synthetic: true }],
    }) as MaintenanceDecision[];
    expect(d.visitId).toBe('v-first');
    expect(d.latestOdometer?.evidenceId).toBe('o2');
  });
});
