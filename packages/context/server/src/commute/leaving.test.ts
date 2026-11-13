// "When you leave home" on a commute confirm card (2026-11-13, behind CONTEXT_COMMUTE_LEAVING until track B accepts P1).
import { describe, expect, it } from 'vitest';
import { conditionForB } from '../outbox/events';
import { approvedCondition, type CommuteCondition } from '../proposal/conditions';
import { seoulTime } from '../synthetic/commute-scenario';
import { afterRejection } from './after-rejection';
import { judgeCommute, leavingFor, type VisitInput } from './judge-commute';

const NOW = seoulTime('2026-11-02', '00:00');
const HOME = 'home';
const OFFICE = 'office';
const CAFE = 'cafe';
const on = { leaving: true };

let seq = 0;
function trip(date: string, departure: string, from = HOME, to = OFFICE): VisitInput[] {
  const exitAt = seoulTime(date, departure);
  return [
    { evidenceId: `e${++seq}`, placeId: from, kind: 'geofence_exit', at: exitAt, synthetic: true },
    { evidenceId: `e${++seq}`, placeId: to, kind: 'geofence_enter', at: new Date(exitAt.getTime() + 35 * 60_000), synthetic: true },
  ];
}

// Weekdays from 2026-10-05 (Mon) to 2026-10-30.
const WEEKDAYS = ['05', '06', '07', '08', '09', '12', '13', '14', '15', '16', '19', '20', '21', '22', '23', '26', '27', '28', '29', '30']
  .map((d) => `2026-10-${d}`);
/** A flexible worker: departures from 08:00 to 09:50, never two weeks the same. */
const FLEXIBLE = ['08:00', '09:40', '08:30', '09:10', '08:50', '09:50', '08:10', '09:20', '08:40', '09:30'];
const flexibleVisits = (from = HOME) => FLEXIBLE.flatMap((t, i) => trip(WEEKDAYS[10 + i], t, from));
const registered = { homePlaceId: HOME, officePlaceId: OFFICE };

describe('leaving home on a commute confirm card', () => {
  it('is offered to a flexible worker who leaves home, with the departures widened by 30 minutes', () => {
    const decision = judgeCommute({ now: NOW, registered, visits: flexibleVisits() }, on);
    expect(decision.outcome).toBe('confirm_proposal');
    expect(decision.departure).toBeUndefined();
    expect(decision.leaving).toEqual({ placeId: HOME, between: ['07:30', '10:20'], observed: ['08:00', '09:50'], days: 10 });
  });

  it('is not offered while the switch is off, so nothing changes for track B today', () => {
    const decision = judgeCommute({ now: NOW, registered, visits: flexibleVisits() });
    expect(decision.outcome).toBe('confirm_proposal');
    expect(decision.leaving).toBeUndefined();
  });

  it('never replaces a time that can be proposed', () => {
    const visits = WEEKDAYS.slice(10).flatMap((d) => trip(d, '08:05'));
    const decision = judgeCommute({ now: NOW, registered, visits }, on);
    expect(decision.outcome).toBe('timed_proposal');
    expect(decision.leaving).toBeUndefined();
  });

  it('needs a registered home, and most days starting from it', () => {
    expect(judgeCommute({ now: NOW, registered: { officePlaceId: OFFICE }, visits: flexibleVisits() }, on).leaving).toBeUndefined();
    // Four of ten days from a cafe: 6 of 10 home exits is under 70 %.
    const mixed = FLEXIBLE.flatMap((t, i) => trip(WEEKDAYS[10 + i], t, i < 4 ? CAFE : HOME));
    expect(judgeCommute({ now: NOW, registered, visits: mixed }, on).leaving).toBeUndefined();
  });

  it('needs as many days as a timed proposal', () => {
    const visits = FLEXIBLE.slice(0, 2).flatMap((t, i) => trip(WEEKDAYS[18 + i], t));
    const decision = judgeCommute({ now: NOW, registered, visits }, on);
    expect(decision.observedDays).toBe(2);
    expect(decision.leaving).toBeUndefined();
  });

  it('turns a flexible worker without a registered office from observing into a confirm card', () => {
    const decision = judgeCommute({ now: NOW, registered: { homePlaceId: HOME }, visits: flexibleVisits() }, on);
    expect(decision.outcome).toBe('confirm_proposal');
    expect(decision.placeId).toBe(OFFICE);
    expect(decision.leaving?.placeId).toBe(HOME);
  });

  it('keeps the window inside the morning commute hours', () => {
    const early = ['05:10', '06:00', '05:20'].flatMap((t, i) => trip(WEEKDAYS[17 + i], t));
    const decision = judgeCommute({ now: NOW, registered, visits: early }, on);
    expect(decision.leaving?.between).toEqual(['05:00', '06:30']);
    const days = judgeCommute({ now: NOW, registered, visits: ['10:30', '09:00', '10:50'].flatMap((t, i) => trip(WEEKDAYS[17 + i], t)) }).days;
    expect(leavingFor(days, HOME)?.between).toEqual(['08:30', '11:00']);
  });

  it('is read again from the days after a rejection only', () => {
    const decision = judgeCommute({ now: NOW, registered, visits: flexibleVisits() }, on);
    // Rejected on 22 October: six days remain, from 08:10 to 09:50.
    const { afterRest } = afterRejection(decision, seoulTime('2026-10-22', '12:00'), null);
    expect(afterRest.observedDays).toBe(6);
    expect(afterRest.leaving).toEqual({ placeId: HOME, between: ['07:40', '10:20'], observed: ['08:10', '09:50'], days: 6 });
  });
});

describe('approving a leaving-home card', () => {
  const card: CommuteCondition = { kind: 'commute', weekdays: [1, 2, 3, 4, 5], departure: null, timeZone: 'Asia/Seoul',
    leaving: { placeId: HOME, between: ['07:30', '10:20'] } };

  it('as it is asks track B to start on leaving home, in the shape proposed for state.when', () => {
    expect(conditionForB(approvedCondition(card, null), NOW)).toEqual({
      kind: 'commute', weekdays: [1, 2, 3, 4, 5], departureLocalTime: null, timeZone: 'Asia/Seoul',
      when: { metric: 'left_place', placeId: HOME, weekdays: [1, 2, 3, 4, 5], between: ['07:30', '10:20'] },
    });
  });

  it('with fewer weekdays keeps leaving home on those days', () => {
    const body = conditionForB(approvedCondition(card, { weekdays: [1, 3, 5] }), NOW);
    expect(body).toMatchObject({ departureLocalTime: null, when: { weekdays: [1, 3, 5] } });
  });

  it('with a time becomes an ordinary weekly routine', () => {
    const approved = approvedCondition(card, { departureLocalTime: '08:40' });
    expect(approved).not.toHaveProperty('leaving');
    expect(conditionForB(approved, NOW)).toEqual({ kind: 'commute', weekdays: [1, 2, 3, 4, 5], departureLocalTime: '08:40', timeZone: 'Asia/Seoul' });
  });
});
