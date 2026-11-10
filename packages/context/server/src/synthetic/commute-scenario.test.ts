import { describe, expect, it } from 'vitest';
import { buildCommuteScenario, commuteDays, commuteScenario, stableId } from './commute-scenario';

const seoul = (d: Date) => new Date(d.getTime() + 9 * 3_600_000);
const seoulDate = (d: Date) => seoul(d).toISOString().slice(0, 10);
const seoulMinutes = (d: Date) => seoul(d).getUTCHours() * 60 + seoul(d).getUTCMinutes();

function morningHomeExits() {
  const rows = buildCommuteScenario();
  const homeFence = rows.geofences.find((g) => g.alertRef === 'synthetic-alert-home');
  return rows.visitObservations
    .filter((v) => v.visitKind === 'geofence_exit' && v.geofenceId === homeFence?.id)
    .map((v) => rows.evidence.find((e) => e.id === v.evidenceId)?.observedAt as Date)
    .filter((at) => seoulMinutes(at) >= 5 * 60 && seoulMinutes(at) < 11 * 60);
}

describe('synthetic commute scenario', () => {
  it('produces the row counts recorded in the design note', () => {
    const rows = buildCommuteScenario();
    expect(rows.places).toHaveLength(2);
    expect(rows.geofences).toHaveLength(2);
    expect(rows.placeListItems).toHaveLength(2);
    expect(rows.visitObservations).toHaveLength(68);
    expect(rows.evidence).toHaveLength(69);
  });

  it('has 17 commute days and no trips on days off or weekends', () => {
    const days = commuteDays();
    expect(days).toHaveLength(17);
    const rows = buildCommuteScenario();
    const visitDays = new Set(rows.evidence.filter((e) => e.kind === 'visit').map((e) => seoulDate(e.observedAt as Date)));
    for (const off of commuteScenario.daysOff) expect(visitDays.has(off)).toBe(false);
    for (const day of visitDays) expect([0, 6]).not.toContain(new Date(`${day}T00:00:00Z`).getUTCDay());
  });

  it('marks every row as synthetic test data', () => {
    const rows = buildCommuteScenario();
    for (const row of [...rows.places, ...rows.geofences, ...rows.evidence]) {
      expect(row.dataMode).toBe('test');
      expect(row.dataOrigin).toBe('synthetic_seed');
    }
    for (const row of rows.evidence) expect(row.scenarioRef).toBe(commuteScenario.ref);
  });

  it('gives morning departures with median 08:05, one late day, and 16 days within 30 minutes', () => {
    const exits = morningHomeExits();
    expect(exits).toHaveLength(17);
    const minutes = exits.map(seoulMinutes).sort((a, b) => a - b);
    const median = minutes[Math.floor(minutes.length / 2)];
    expect(median).toBe(8 * 60 + 5);
    expect(minutes.filter((m) => Math.abs(m - median) <= 30)).toHaveLength(16);
    const late = exits.find((at) => seoulDate(at) === commuteScenario.lateDay.date) as Date;
    expect(seoulMinutes(late)).toBe(9 * 60 + 20);
  });

  it('is deterministic so reloading does not create duplicates', () => {
    expect(buildCommuteScenario()).toEqual(buildCommuteScenario());
    expect(stableId('a')).toBe(stableId('a'));
    expect(stableId('a')).not.toBe(stableId('b'));
    expect(stableId('a')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
