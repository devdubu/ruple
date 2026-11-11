import { describe, expect, it } from 'vitest';
import { buildShowcaseAnswer, buildShowcaseScenario, buildShowcaseVehicleNow, showcasePlaceId, showcaseScenario } from './showcase-scenario';

describe('showcase scenario', () => {
  const rows = buildShowcaseScenario();

  it('gives every evidence row its own ID, even when two places are visited on one day', () => {
    const ids = rows.evidence.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('holds one user, in test mode, marked as synthetic', () => {
    expect(new Set(rows.evidence.map((row) => row.subjectRef))).toEqual(new Set([showcaseScenario.subjectRef]));
    expect(rows.evidence.every((row) => row.dataMode === 'test' && row.dataOrigin === 'synthetic_seed')).toBe(true);
  });

  it('has the places each card kind needs', () => {
    expect(rows.places.map((place) => place.name).sort()).toEqual(['동네 마트', '동네 정비소', '손세차장', '우리집', '타이어 가게', '회사']);
    expect(rows.placeListItems.filter((item) => item.placeId).map((item) => item.category)).toEqual(['HOME', 'OFFICE', 'DEFAULT']);
  });

  it('commutes on weekdays only, leaving out the days off', () => {
    const homeExits = rows.visitObservations.filter((v) => v.visitKind === 'geofence_exit' && v.geofenceId === rows.geofences[0].id);
    // 19 weekdays from Tue 10/13 to Fri 11/06 (11/07 is a Saturday), less two days off.
    expect(homeExits).toHaveLength(17);
  });

  it('answers engine oil at the shop, and stamps vehicle values just before the given time', () => {
    const answer = buildShowcaseAnswer();
    expect(answer.userDeclarations[0]).toMatchObject({ declarationKey: 'maintenance_item_done', valueText: 'engine_oil' });
    expect(answer.evidence[0].placeId).toBe(showcasePlaceId('shop'));
    const now = new Date('2026-11-11T00:00:00Z');
    const vehicle = buildShowcaseVehicleNow(now);
    expect(vehicle.vehicleStateReadings.map((r) => r.metric).sort()).toEqual(['cabin_temperature_c', 'door_lock', 'fuel_percent', 'range_remaining_m']);
    expect(vehicle.evidence.every((row) => (row.receivedAt as Date) < now)).toBe(true);
  });
});
