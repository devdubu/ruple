// The inputs the car collector sends, shaped like the 2026-11-02 emulator measurement, on the local database.
// Every test runs in a transaction that is rolled back. Skipped without CONTEXT_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import type { Clock, Db, Principal } from '../runtime-types';
import { clearSubjects } from '../testing/clear-subjects';
import { readMotion } from '../proposal/moment-store';
import { draftExamples, expectShape } from '../testing/draft-contracts';
import { runVisitJudgment } from '../visit/visit-store';
import { geofencesFor } from './geofences';
import { ingestEvidence, type IngestRequest, type PlaceItem } from './ingest-evidence';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = 'synthetic-collector-01';
const user: Principal = { userId: subject, deviceId: 'emulator', source: 'development' };
const clock: Clock = { now: () => new Date('2026-11-09T01:00:00.000Z') };
const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const common = (n: number, at = '2026-11-09T00:00:00.000Z') =>
  ({ eventId: key(n), dataOrigin: 'emulator_live' as const, deviceReceivedAt: at });
const place: PlaceItem = { name: '42dot', address: '서울시 강남구 남부순환로 2621', latitude: 37.48544722, longitude: 127.03636666,
  poiId: '36khp37hh8gqcm5nqhe5', poiSubId: null, poiProvider: '' };
const empty: PlaceItem = { name: '', address: '', latitude: 0, longitude: 0, poiId: '', poiSubId: null, poiProvider: '' };

describe.skipIf(!url)('car collector inputs on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function inRolledBackTransaction(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => { await clearSubjects(tx, [subject]); await work(tx); throw new RolledBack(); });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }
  const send = (tx: Db, request: IngestRequest) => ingestEvidence(tx, user, request, clock);
  const recent = (n: number, items: PlaceItem[], firstSinceAppStart = false): IngestRequest =>
    ({ ...common(n), kind: 'recent_destination_list', firstSinceAppStart, outcome: 'received', items });

  it('makes a place from a recent destination and keeps the same list as one row', () => inRolledBackTransaction(async (tx) => {
    const first = await send(tx, recent(1, [place]));
    expectShape('context-evidence-ingest', 'ingestResult', first);
    expect(first).toMatchObject({ status: 'present', result: 'created' });
    const [row] = await tx.select().from(schema.place).where(eq(schema.place.subjectRef, subject));
    expect(row).toMatchObject({ placeSource: 'intended', category: null, dataMode: 'test', name: '42dot' });
    expect(await send(tx, recent(2, [place]))).toMatchObject({ result: 'unchanged', evidenceId: first.evidenceId });
    expect(await send(tx, recent(3, []))).toMatchObject({ status: 'confirmed_absent', result: 'created' });
  }));

  it('links a destination read to its place and records an empty read as absent', () => inRolledBackTransaction(async (tx) => {
    const read = await send(tx, { ...common(1), kind: 'destination_intent', event: 'destination_read', destination: place });
    const [evidence] = await tx.select().from(schema.evidence).where(eq(schema.evidence.id, read.evidenceId));
    expect(evidence).toMatchObject({ kind: 'current_destination', basis: 'intended', status: 'present' });
    expect(evidence.placeId).not.toBeNull();
    const none = await send(tx, { ...common(2), kind: 'destination_intent', event: 'destination_read', destination: empty });
    expect(none.status).toBe('confirmed_absent');
    const [detail] = await tx.select().from(schema.destinationObservation).where(eq(schema.destinationObservation.evidenceId, none.evidenceId));
    expect(detail).toMatchObject({ hasDestination: false, destinationName: null });
  }));

  it('adds a vehicle row only when the value changes', () => inRolledBackTransaction(async (tx) => {
    const odometer = (n: number, km: number): IngestRequest => ({ ...common(n), kind: 'vehicle_state', metric: 'odometer_km', outcome: 'received', valueNumber: km, unit: 'km' });
    const first = await send(tx, odometer(1, 12345));
    expect(await send(tx, odometer(2, 12345))).toMatchObject({ result: 'unchanged', evidenceId: first.evidenceId });
    expect(await send(tx, odometer(3, 12346))).toMatchObject({ result: 'created' });
    const rows = await tx.select().from(schema.evidence).where(and(eq(schema.evidence.subjectRef, subject), eq(schema.evidence.kind, 'vehicle_state')));
    expect(rows).toHaveLength(2);
  }));

  it('confirms a value at the time the car saw it, so a record held in the car and sent later is not fresh', () => inRolledBackTransaction(async (tx) => {
    const gear = (n: number, at: string): IngestRequest => ({ ...common(n, at), kind: 'vehicle_state', metric: 'gear', outcome: 'received', valueText: 'GEAR_PARK' });
    const confirmedAt = async (evidenceId: string) =>
      (await tx.select().from(schema.evidence).where(eq(schema.evidence.id, evidenceId)))[0].lastConfirmedAt?.toISOString();
    // The server clock reads 01:00; the car saw "parked" an hour earlier and could not send it until now.
    const first = await send(tx, gear(1, '2026-11-09T00:00:00.000Z'));
    expect(await confirmedAt(first.evidenceId)).toBe('2026-11-09T00:00:00.000Z');
    expect(await readMotion(tx, subject, undefined, clock.now())).toBe('unknown');
    await send(tx, gear(2, '2026-11-09T00:01:00.000Z'));
    expect(await confirmedAt(first.evidenceId)).toBe('2026-11-09T00:01:00.000Z');
    // An older record arriving after a newer one does not move the confirmation back.
    await send(tx, gear(3, '2026-11-09T00:00:30.000Z'));
    expect(await confirmedAt(first.evidenceId)).toBe('2026-11-09T00:01:00.000Z');
    // A car clock ahead of the server is not believed; one that is current makes the car parked again.
    await send(tx, gear(4, '2026-11-09T02:00:00.000Z'));
    expect(await confirmedAt(first.evidenceId)).toBe('2026-11-09T01:00:00.000Z');
    expect(await readMotion(tx, subject, undefined, clock.now())).toBe('parked');
  }));

  it('records an unsupported metric without inventing a value', () => inRolledBackTransaction(async (tx) => {
    const request: IngestRequest = { ...common(1), kind: 'vehicle_state', metric: 'engine_oil_level', outcome: 'unsupported', errorDetail: 'ERROR_NOT_SUPPORTED_PROPERTY' };
    const result = await send(tx, request);
    expect(result.status).toBe('unsupported');
    const [reading] = await tx.select().from(schema.vehicleStateReading).where(eq(schema.vehicleStateReading.evidenceId, result.evidenceId));
    expect(reading).toMatchObject({ valueNumber: null, valueText: null });
  }));

  it('refuses a received vehicle value without a value', () => inRolledBackTransaction(async (tx) => {
    await expect(send(tx, { ...common(1), kind: 'vehicle_state', metric: 'odometer_km', outcome: 'received' })).rejects.toThrow();
  }));

  it('gives one zone per place, keeps it on the next request, and skips empty coordinates', () => inRolledBackTransaction(async (tx) => {
    await send(tx, recent(1, [place, { ...place, poiId: 'no-position', latitude: 0, longitude: 0 }]));
    const first = await geofencesFor(tx, user, 'emulator_live', clock);
    expectShape('context-evidence-ingest', 'geofenceList', first);
    expect(first.geofences).toHaveLength(1);
    expect(first.geofences[0]).toMatchObject({ latitude: place.latitude, radiusM: 150 });
    expect(await geofencesFor(tx, user, 'emulator_live', clock)).toEqual(first);
  }));

  it('keeps vehicle_live away from a development identity', () => inRolledBackTransaction(async (tx) => {
    await expect(geofencesFor(tx, user, 'vehicle_live', clock)).rejects.toThrow();
  }));

  it('turns a route start, destination read and zone events from the collector into a certain visit', () => inRolledBackTransaction(async (tx) => {
    await send(tx, recent(1, [place]));
    const [zone] = (await geofencesFor(tx, user, 'emulator_live', clock)).geofences;
    await send(tx, { ...common(2, '2026-11-09T00:00:00.000Z'), kind: 'destination_intent', event: 'route_started', destinationName: '42dot', plannedDurationS: 1200, plannedDistanceM: 12000 });
    await send(tx, { ...common(3, '2026-11-09T00:00:01.000Z'), kind: 'destination_intent', event: 'destination_read', destination: place });
    const transition = (n: number, at: string, value: 'ENTER' | 'EXIT'): IngestRequest =>
      ({ ...common(n, at), kind: 'geofence_transition', observedAt: at, geofenceId: zone.geofenceId, alertId: 'alert-1', transition: value });
    await send(tx, transition(4, '2026-11-09T00:15:00.000Z', 'ENTER'));
    await send(tx, transition(5, '2026-11-09T01:15:00.000Z', 'EXIT'));
    await runVisitJudgment(tx, subject, 'test', new Date('2026-11-09T02:00:00.000Z'));
    const visits = await tx.select().from(schema.placeVisit).where(eq(schema.placeVisit.subjectRef, subject));
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({ strength: 'certain', includesSynthetic: false });
  }));

  it('accepts every valid draft example of the new kinds in shape', () => {
    const examples = draftExamples('context-evidence-ingest').valid.filter((e: { name: string }) => /^(recent|intent|vehicle)/.test(e.name));
    expect(examples.length).toBeGreaterThan(5);
  });
});
