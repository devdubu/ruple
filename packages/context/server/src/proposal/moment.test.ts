import { describe, expect, it } from 'vitest';
import { asksPlacesNow, forMoment, motionOf, showsNow, type MomentContext } from './moment';

// Thursday 12 November 2026 in Seoul.
const at = (hhmm: string) => new Date(`2026-11-12T${hhmm}:00+09:00`);
const context = (over: Partial<MomentContext>): MomentContext => ({ surface: 'phone', motion: 'unknown', now: at('20:00'), justVisited: new Set(), ...over });
const commute = { routineKind: 'commute', placeId: 'office', departure: '08:05', weekdays: [1, 2, 3, 4, 5] };
const wash = { routineKind: 'accumulation', placeId: 'wash' };
const shop = { routineKind: 'maintenance', placeId: 'shop' };

describe('when a card is worth showing', () => {
  it('reads parked only from a park gear', () => {
    expect(motionOf('GEAR_PARK')).toBe('parked');
    expect(motionOf('GEAR_DRIVE')).toBe('moving');
    expect(motionOf('GEAR_REVERSE')).toBe('moving');
    expect(motionOf(null)).toBe('unknown');
  });

  it('shows nothing in a moving car', () => {
    expect(forMoment([shop, wash, commute], context({ surface: 'car', motion: 'moving' }))).toEqual([]);
  });

  it('puts the place just visited first when parked, keeping the order otherwise', () => {
    const parked = context({ surface: 'car', motion: 'parked', justVisited: new Set(['wash']) });
    expect(forMoment([shop, wash, commute], parked).map((c) => c.placeId)).toEqual(['wash', 'shop', 'office']);
  });

  it('keeps the order in a car with no gear reading', () => {
    expect(forMoment([shop, wash], context({ surface: 'car', justVisited: new Set(['wash']) })).map((c) => c.placeId)).toEqual(['shop', 'wash']);
  });

  it('holds a commute card back on the phone in the hour around its departure, on its own weekdays', () => {
    expect(showsNow(commute, context({ now: at('07:10') }))).toBe(false);
    expect(showsNow(commute, context({ now: at('09:05') }))).toBe(false);
    expect(showsNow(commute, context({ now: at('09:06') }))).toBe(true);
    expect(showsNow(commute, context({ now: new Date('2026-11-14T08:05:00+09:00') }))).toBe(true);
    expect(showsNow({ ...commute, departure: null }, context({ now: at('08:05') }))).toBe(true);
    expect(showsNow(wash, context({ now: at('08:05') }))).toBe(true);
  });

  it('asks about places on the phone, and in the car only when parked', () => {
    expect(asksPlacesNow('phone', 'unknown')).toBe(true);
    expect(asksPlacesNow('car', 'parked')).toBe(true);
    expect(asksPlacesNow('car', 'moving')).toBe(false);
    expect(asksPlacesNow('car', 'unknown')).toBe(false);
  });
});
