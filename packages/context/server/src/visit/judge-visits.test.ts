import { describe, expect, it } from 'vitest';
import { buildCommuteScenario, commuteDays } from '../synthetic/commute-scenario';
import {
  buildCancelledRouteScenario, buildCarWashScenario, buildMaintenanceScenario, buildSingleVisitScenario,
} from '../synthetic/core-scenarios';
import type { ScenarioRows } from '../synthetic/load';
import { judgeVisits, type IntentEvent, type ZoneEvent } from './judge-visits';

// Same mapping as visit-store.ts readVisitInput, without the database.
function inputOf(rows: ScenarioRows) {
  const evidence = new Map(rows.evidence.map((e) => [e.id as string, e]));
  const zoneEvents: ZoneEvent[] = rows.visitObservations.map((v) => {
    const e = evidence.get(v.evidenceId)!;
    return { evidenceId: v.evidenceId, placeId: e.placeId as string, kind: v.visitKind as ZoneEvent['kind'],
      at: (e.observedAt ?? e.deviceReceivedAt) as Date, exact: Boolean(e.observedAt), synthetic: true,
      vehicleRef: e.vehicleRef ?? null };
  });
  const intents: IntentEvent[] = rows.destinationObservations.map((d) => {
    const e = evidence.get(d.evidenceId)!;
    return { evidenceId: d.evidenceId, event: d.intentEvent as IntentEvent['event'], placeId: e.placeId ?? null,
      hasDestination: d.hasDestination, plannedDurationS: d.plannedDurationS ?? null, at: e.deviceReceivedAt as Date,
      synthetic: true };
  });
  return { zoneEvents, intents };
}
const judge = (rows: ScenarioRows) => { const i = inputOf(rows); return judgeVisits(i.zoneEvents, i.intents); };
const seoul = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 16);

describe('visit judgment on the synthetic scenarios', () => {
  it('S2: four car wash visits, the first certain (navigation), the rest observed, last 2026-08-01 14:10', () => {
    const visits = judge(buildCarWashScenario());
    expect(visits.map((v) => [seoul(v.arrivedAt), v.strength])).toEqual([
      ['2026-04-18T14:05', 'certain'],
      ['2026-05-24T14:00', 'observed'],
      ['2026-06-27T13:50', 'observed'],
      ['2026-08-01T14:10', 'observed'],
    ]);
    expect(seoul(visits[3].departedAt!)).toBe('2026-08-01T14:40');
    expect(visits[0].evidence.map((e) => e.role)).toEqual(['intent', 'intent', 'arrival', 'departure']);
  });

  it('S3: one mart visit', () => {
    const visits = judge(buildSingleVisitScenario());
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({ strength: 'observed', timePrecision: 'exact', includesSynthetic: true });
  });

  it('S4: one certain shop visit with its departure', () => {
    const visits = judge(buildMaintenanceScenario());
    expect(visits.map((v) => [seoul(v.arrivedAt), seoul(v.departedAt!), v.strength]))
      .toEqual([['2026-05-09T10:20', '2026-05-09T11:30', 'certain']]);
  });

  it('S6: a cancelled destination with no zone entry makes no visit', () => {
    expect(judge(buildCancelledRouteScenario())).toEqual([]);
  });

  it('S1: office every commute day; home visits from each evening until the next morning', () => {
    const rows = buildCommuteScenario();
    const visits = judge(rows);
    const office = rows.places[1].id;
    expect(visits.filter((v) => v.placeId === office)).toHaveLength(commuteDays().length);
    const home = visits.filter((v) => v.placeId !== office);
    expect(home).toHaveLength(commuteDays().length);
    // Each evening home visit departs at the next commute morning; the last one is still open.
    expect(home.slice(0, -1).every((v) => v.departedAt !== null)).toBe(true);
    expect(home[home.length - 1].departedAt).toBeNull();
  });
});

describe('visit judgment rules', () => {
  const place = 'place-1';
  const t = (hhmm: string) => new Date(`2026-10-10T${hhmm}:00+09:00`);
  let n = 0;
  const zone = (kind: ZoneEvent['kind'], hhmm: string): ZoneEvent =>
    ({ evidenceId: `z${n++}`, placeId: place, kind, at: t(hhmm), exact: true, synthetic: false, vehicleRef: null });
  const intent = (event: IntentEvent['event'], hhmm: string, plannedDurationS: number | null = null): IntentEvent => ({
    evidenceId: `i${n++}`, event, placeId: event === 'destination_read' ? place : null, hasDestination: true,
    plannedDurationS, at: t(hhmm), synthetic: false,
  });
  const route = (hhmm: string, plannedS: number) => {
    const read = intent('destination_read', hhmm);
    read.at = new Date(read.at.getTime() + 1_000);
    return [intent('route_started', hhmm, plannedS), read];
  };

  it('merges a re-entry within 30 minutes into one visit and keeps the last exit as the departure', () => {
    const visits = judgeVisits(
      [zone('geofence_enter', '10:00'), zone('geofence_exit', '10:10'), zone('geofence_enter', '10:30'),
        zone('geofence_exit', '11:00')], []);
    expect(visits).toHaveLength(1);
    expect(seoul(visits[0].departedAt!)).toBe('2026-10-10T11:00');
    expect(visits[0].evidence.map((e) => e.role)).toEqual(['arrival', 'merged', 'merged', 'departure']);
  });

  it('starts a new visit after more than 30 minutes', () => {
    expect(judgeVisits([zone('geofence_enter', '10:00'), zone('geofence_exit', '10:10'),
      zone('geofence_enter', '10:41')], [])).toHaveLength(2);
  });

  it('a re-entry with no later exit leaves the visit open', () => {
    const [visit] = judgeVisits([zone('geofence_enter', '10:00'), zone('geofence_exit', '10:10'),
      zone('geofence_enter', '10:20')], []);
    expect(visit.departedAt).toBeNull();
  });

  it('ignores an exit with no entry (the zone was entered before it was known)', () => {
    expect(judgeVisits([zone('geofence_exit', '09:00')], [])).toEqual([]);
  });

  it('certain within max(2 × planned, 2 hours) of the route start, observed after it', () => {
    const inside = judgeVisits([zone('geofence_enter', '11:55')], route('10:00', 600));
    expect(inside[0].strength).toBe('certain');
    const longRoute = judgeVisits([zone('geofence_enter', '15:30')], route('10:00', 3 * 3600));
    expect(longRoute[0].strength).toBe('certain');
    const late = judgeVisits([zone('geofence_enter', '12:05')], route('10:00', 600));
    expect(late[0].strength).toBe('observed');
  });

  it('a route cancelled before the entry does not make the visit certain', () => {
    const visits = judgeVisits([zone('geofence_enter', '10:30')],
      [...route('10:00', 1800), intent('route_cancelled', '10:10')]);
    expect(visits[0].strength).toBe('observed');
  });

  it('a route to another place does not count', () => {
    const other = route('10:00', 1800).map((e) => ({ ...e, placeId: e.placeId && 'place-2' }));
    expect(judgeVisits([zone('geofence_enter', '10:30')], other)[0].strength).toBe('observed');
  });

  it('does not count a stay under five minutes as a visit', () => {
    expect(judgeVisits([zone('geofence_enter', '10:30'), zone('geofence_exit', '10:33')], [])).toHaveLength(0);
  });

  it('counts a stay of five minutes', () => {
    expect(judgeVisits([zone('geofence_enter', '10:30'), zone('geofence_exit', '10:35')], [])).toHaveLength(1);
  });

  it('counts a short stop the user navigated to', () => {
    expect(judgeVisits([zone('geofence_enter', '10:30'), zone('geofence_exit', '10:33')], route('10:00', 1800))[0].strength).toBe('certain');
  });

  it('keeps a visit whose departure was never recorded', () => {
    expect(judgeVisits([zone('geofence_enter', '10:30')], [])).toHaveLength(1);
  });
});
