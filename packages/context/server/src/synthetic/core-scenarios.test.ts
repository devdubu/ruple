import { describe, expect, it } from 'vitest';
import {
  buildCancelledRouteScenario, buildCarWashScenario, buildCoreScenarios, buildMaintenanceScenario,
  buildSingleVisitScenario, carWashScenario,
} from './core-scenarios';
import type { ScenarioRows } from './load';

const seoulIso = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 16);

function zoneEvents(rows: ScenarioRows, kind: 'geofence_enter' | 'geofence_exit') {
  return rows.visitObservations.filter((v) => v.visitKind === kind)
    .map((v) => rows.evidence.find((e) => e.id === v.evidenceId)?.observedAt as Date)
    .sort((a, b) => a.getTime() - b.getTime());
}

function intents(rows: ScenarioRows) {
  return rows.destinationObservations.map((d) => ({
    ...d, evidence: rows.evidence.find((e) => e.id === d.evidenceId),
  }));
}

describe('core synthetic scenarios', () => {
  it('S2 learns the car wash from a navigation destination and enters its zone 4 times about 5 weeks apart', () => {
    const rows = buildCarWashScenario();
    expect(rows.places).toHaveLength(1);
    expect(rows.places[0]).toMatchObject({ placeSource: 'intended', address: carWashScenario.place.address });

    const [start, read] = intents(rows);
    // RouteStartInfo has no place identifier; the destination read right after it does.
    expect(start).toMatchObject({ intentEvent: 'route_started', hasDestination: true });
    expect(start.evidence?.placeId).toBeNull();
    expect(read).toMatchObject({ intentEvent: 'destination_read', hasDestination: true });
    expect(read.evidence?.placeId).toBe(rows.places[0].id);
    // Navigation callbacks carry no time.
    expect(start.evidence?.observedAt).toBeUndefined();

    // The zone is registered before the first entry, so the first visit is visible.
    const enters = zoneEvents(rows, 'geofence_enter');
    expect(enters).toHaveLength(4);
    expect(rows.geofences[0].registeredAt!.getTime()).toBeLessThan(enters[0].getTime());
    const gaps = enters.slice(1).map((at, i) => Math.round((at.getTime() - enters[i].getTime()) / 86_400_000));
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(33);
    for (const gap of gaps) expect(gap).toBeLessThanOrEqual(37);
    // Same last visit as track B's mockup.
    expect(seoulIso(enters[3])).toBe('2026-08-01T14:10');
  });

  it('S3 has one registered DEFAULT bookmark and a single visit', () => {
    const rows = buildSingleVisitScenario();
    expect(rows.places[0]).toMatchObject({ placeSource: 'registered', category: null });
    expect(rows.placeListItems.filter((i) => i.hasContent)).toEqual([
      expect.objectContaining({ category: 'DEFAULT', placeId: rows.places[0].id }),
    ]);
    expect(zoneEvents(rows, 'geofence_enter')).toHaveLength(1);
  });

  it('S4 has one maintenance shop visit and odometer readings that only grow', () => {
    const rows = buildMaintenanceScenario();
    expect(rows.places[0]).toMatchObject({ category: 'maintenance', categorySource: 'rule' });
    const enters = zoneEvents(rows, 'geofence_enter');
    expect(enters).toHaveLength(1);
    const readings = rows.vehicleStateReadings.map((r) => r.valueNumber as number);
    expect(readings).toHaveLength(7);
    expect([...readings].sort((a, b) => a - b)).toEqual(readings);
    expect(new Set(readings).size).toBe(readings.length);
    for (const r of rows.vehicleStateReadings) expect(r).toMatchObject({ metric: 'odometer_km', unit: 'km' });
    // A reading exists at the visit, so the visit has an odometer value.
    const atVisit = rows.evidence.find((e) => e.kind === 'vehicle_state')?.deviceReceivedAt;
    expect(atVisit?.getTime()).toBe(enters[0].getTime());
  });

  it('S6 sets a destination, cancels it, and never enters the zone', () => {
    const rows = buildCancelledRouteScenario();
    expect(intents(rows).map((i) => [i.intentEvent, i.hasDestination, i.evidence?.status])).toEqual([
      ['route_started', true, 'present'],
      ['destination_read', true, 'present'],
      ['route_cancelled', false, 'present'],
      ['destination_read', false, 'confirmed_absent'],
    ]);
    expect(rows.geofences).toHaveLength(1);
    expect(rows.visitObservations).toHaveLength(0);
  });

  it('keeps each scenario on its own synthetic test user with unique, stable IDs', () => {
    const all = buildCoreScenarios();
    const subjects = new Set<string>();
    const ids = new Set<string>();
    for (const { ref, rows } of all) {
      const subjectsHere = new Set([...rows.places, ...rows.geofences, ...rows.evidence].map((r) => r.subjectRef));
      expect(subjectsHere.size).toBe(1);
      subjects.add([...subjectsHere][0]);
      for (const row of [...rows.places, ...rows.geofences, ...rows.evidence]) {
        expect(row).toMatchObject({ dataMode: 'test', dataOrigin: 'synthetic_seed' });
        expect(ids.has(row.id as string)).toBe(false);
        ids.add(row.id as string);
      }
      for (const row of rows.evidence) expect(row.scenarioRef).toBe(ref);
    }
    expect(subjects.size).toBe(all.length);
    expect(buildCoreScenarios()).toEqual(all);
  });
});
