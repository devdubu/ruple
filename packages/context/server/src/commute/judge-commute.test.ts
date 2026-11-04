import { describe, expect, it } from 'vitest';
import { buildCommuteScenario, seoulTime } from '../synthetic/commute-scenario';
import { judgeCommute, type VisitInput } from './judge-commute';

const NOW = seoulTime('2026-11-02', '00:00');
const HOME = 'home';
const OFFICE = 'office';
const SHOP = 'shop';

let seq = 0;
function trip(date: string, departure: string, to = OFFICE, travelMin = 35): VisitInput[] {
  const exitAt = seoulTime(date, departure);
  return [
    { evidenceId: `e${++seq}`, placeId: HOME, kind: 'geofence_exit', at: exitAt, synthetic: true },
    { evidenceId: `e${++seq}`, placeId: to, kind: 'geofence_enter', at: new Date(exitAt.getTime() + travelMin * 60_000), synthetic: true },
  ];
}

// Weekdays from 2026-10-05 (Mon); index 0..19.
const WEEKDAYS = ['05', '06', '07', '08', '09', '12', '13', '14', '15', '16', '19', '20', '21', '22', '23', '26', '27', '28', '29', '30']
  .map((d) => `2026-10-${d}`);

function scenarioInput() {
  const rows = buildCommuteScenario();
  const placeOf = (id: string) => rows.evidence.find((e) => e.id === id)?.placeId as string;
  const visits: VisitInput[] = rows.visitObservations.map((v) => {
    const ev = rows.evidence.find((e) => e.id === v.evidenceId);
    return { evidenceId: v.evidenceId, placeId: placeOf(v.evidenceId), kind: v.visitKind as VisitInput['kind'],
      at: ev?.observedAt as Date, synthetic: ev?.dataOrigin === 'synthetic_seed' };
  });
  const item = (category: string) => rows.placeListItems.find((i) => i.category === category)?.placeId as string;
  return { now: NOW, registered: { homePlaceId: item('HOME'), officePlaceId: item('OFFICE'),
    evidenceId: rows.placeListItems[0].evidenceId, synthetic: true }, visits };
}

describe('judgeCommute', () => {
  it('synthetic scenario: timed proposal 08:05, 16 of 17 days, frequent (T1, T9)', () => {
    const decision = judgeCommute(scenarioInput());
    expect(decision.outcome).toBe('timed_proposal');
    expect(decision.departure).toBe('08:05');
    expect(decision.observedDays).toBe(17);
    expect(decision.matchedDays).toBe(16);
    expect(decision.requiredDays).toBe(12);
    expect(decision.confidence).toBe('frequent');
    expect(decision.includesSynthetic).toBe(true);
    // Evening trips are not commute departures.
    expect(decision.days.every((d) => (d.departureMin as number) < 11 * 60)).toBe(true);
    expect(decision.days.every((d) => d.method === 'home_exit')).toBe(true);
    // Registration + 17 departures + 17 arrivals.
    expect(decision.evidenceIds).toHaveLength(35);
  });

  it('registered office with one observed day gives a confirm proposal (T2)', () => {
    const decision = judgeCommute({ now: NOW, registered: { officePlaceId: OFFICE }, visits: trip(WEEKDAYS[15], '08:05') });
    expect(decision.outcome).toBe('confirm_proposal');
    expect(decision.departure).toBeUndefined();
  });

  it('registered office with no visits still gives a confirm proposal', () => {
    expect(judgeCommute({ now: NOW, registered: { officePlaceId: OFFICE }, visits: [] }).outcome).toBe('confirm_proposal');
  });

  it('registered office with scattered departures falls back to confirm (T13)', () => {
    const times = ['06:10', '07:40', '08:20', '09:30', '10:40'];
    const visits = times.flatMap((t, i) => trip(WEEKDAYS[15 + i], t));
    const decision = judgeCommute({ now: NOW, registered: { officePlaceId: OFFICE }, visits });
    expect(decision.observedDays).toBe(5);
    expect(decision.outcome).toBe('confirm_proposal');
  });

  it('without registration, 6 consistent weekdays give a timed proposal, "sometimes" (T3, T21)', () => {
    const visits = WEEKDAYS.slice(14, 20).flatMap((d) => trip(d, '08:30', SHOP));
    const decision = judgeCommute({ now: NOW, registered: { homePlaceId: HOME }, visits });
    expect(decision.outcome).toBe('timed_proposal');
    expect(decision.placeId).toBe(SHOP);
    expect(decision.departure).toBe('08:30');
    expect(decision.confidence).toBe('sometimes');
  });

  it('without registration, 4 weekdays are not enough', () => {
    const visits = WEEKDAYS.slice(16, 20).flatMap((d) => trip(d, '08:30', SHOP));
    expect(judgeCommute({ now: NOW, registered: {}, visits }).outcome).toBe('observing');
  });

  it('counts a Seoul Monday 08:05 departure (UTC Sunday 23:05) as a weekday (T12)', () => {
    const visits = trip('2026-10-26', '08:05');
    expect(visits[0].at.toISOString()).toBe('2026-10-25T23:05:00.000Z');
    const decision = judgeCommute({ now: NOW, registered: { officePlaceId: OFFICE }, visits });
    expect(decision.observedDays).toBe(1);
  });

  it('uses arrival minus trip duration when no exit is observed (T20)', () => {
    const visits: VisitInput[] = [{ evidenceId: 'nav1', placeId: OFFICE, kind: 'nav_arrival',
      at: seoulTime(WEEKDAYS[19], '08:50'), tripDurationS: 40 * 60, synthetic: true }];
    const decision = judgeCommute({ now: NOW, registered: { officePlaceId: OFFICE }, visits });
    expect(decision.days[0]).toMatchObject({ departureMin: 8 * 60 + 10, method: 'arrival_minus_trip' });
  });

  it('ignores visits outside the 28-day window and on weekends', () => {
    const visits = [...trip('2026-10-02', '08:05'), ...trip('2026-10-31', '08:05'), ...trip('2026-11-02', '08:05')];
    expect(judgeCommute({ now: NOW, registered: { officePlaceId: OFFICE }, visits }).observedDays).toBe(0);
  });
});
