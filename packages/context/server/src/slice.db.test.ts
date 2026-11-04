// Runs the commute slice against a real local database: ingest → judgment → proposal query → response.
// Every test runs inside a transaction that is rolled back, so the database keeps its contents.
// Skipped when CONTEXT_DATABASE_URL is not set (CI and `pnpm check` have no database).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from './db/schema';
import { createDatabase } from './index';
import { readCommuteInput, saveCommuteDecision } from './commute/commute-store';
import { judgeCommute } from './commute/judge-commute';
import { ingestEvidence, type BookmarkItem, type BookmarkListRequest, type GeofenceTransitionRequest } from './ingest/ingest-evidence';
import { getProposal, listProposals } from './proposal/read-proposals';
import { respondToProposal, type ResponseRequest } from './proposal/respond-to-proposal';
import { buildCommuteScenario, commuteScenario, stableId } from './synthetic/commute-scenario';
import { loadScenario } from './synthetic/load';
import { type Clock, ContextError, type Db, type Principal } from './runtime-types';

const url = process.env.CONTEXT_DATABASE_URL;
const s = commuteScenario;
const user: Principal = { userId: s.subjectRef, deviceId: s.deviceRef, source: 'development' };
const stranger: Principal = { userId: 'synthetic-user-99', source: 'development' };
const clock: Clock = { now: () => new Date('2026-11-03T00:00:00.000Z') };
const judgedAt = new Date('2026-11-02T00:00:00+09:00');
const homeGeofenceId = stableId(`${s.ref}:geofence:home`);
const homePlaceId = stableId(`${s.ref}:place:home`);

// Draft contracts, used as producer checks (contracts/drafts/*).
const ajv = new Ajv2020({ allErrors: true });
const draft = (id: string) => JSON.parse(readFileSync(resolve(process.cwd(), `contracts/drafts/${id}/schema.json`), 'utf8'));
const draftExamples = (id: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `contracts/drafts/${id}/examples.json`), 'utf8'));
for (const id of ['context-evidence-ingest', 'context-routine-proposal', 'context-proposal-response']) ajv.addSchema(draft(id));
function expectShape(contract: string, def: string, value: unknown) {
  const check = ajv.getSchema(`urn:ruple:contract:${contract}:0.1.0#/$defs/${def}`);
  if (!check) throw new Error(`missing schema ${contract}#${def}`);
  expect(check(value), JSON.stringify(check.errors)).toBe(true);
}

const item = (category: BookmarkItem['category'], key: 'home' | 'office'): BookmarkItem => ({
  category, name: s[key].name, address: '', latitude: s[key].latitude, longitude: s[key].longitude,
  poiId: s[key].poiId, poiSubId: null, poiProvider: 'synthetic',
});
const bookmarks = (eventId: string, extra: Partial<BookmarkListRequest> = {}): BookmarkListRequest => ({
  eventId, kind: 'bookmark_list', dataOrigin: 'emulator_live', deviceReceivedAt: '2026-11-02T23:59:59.000Z',
  firstSinceAppStart: false, outcome: 'received', items: [item('HOME', 'home'), item('OFFICE', 'office')], ...extra,
});
const homeExit = (eventId: string): GeofenceTransitionRequest => ({
  eventId, kind: 'geofence_transition', dataOrigin: 'emulator_live', deviceReceivedAt: '2026-11-02T23:05:00.002Z',
  observedAt: '2026-11-02T23:05:00.000Z', geofenceId: homeGeofenceId, alertId: 'emulator-alert-home', transition: 'EXIT',
});
const code = (error: unknown) => (error instanceof ContextError ? error.code : String(error));

describe.skipIf(!url)('commute slice on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function inRolledBackTransaction(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await loadScenario(tx, buildCommuteScenario());
        await work(tx);
        throw new RolledBack();
      });
    } catch (error) {
      if (!(error instanceof RolledBack)) throw error;
    }
  }
  async function judged(tx: Db) {
    const decision = judgeCommute(await readCommuteInput(tx, s.subjectRef, 'test', judgedAt));
    const saved = await saveCommuteDecision(tx, s.subjectRef, 'test', decision);
    const proposalId = (saved as { proposalId?: string }).proposalId;
    if (!proposalId) throw new Error('scenario should produce a proposal');
    return { proposalId };
  }

  it('keeps the same bookmark list as one row and only moves its last confirmed time', () => inRolledBackTransaction(async (tx) => {
    const result = await ingestEvidence(tx, user, bookmarks('00000000-0000-4000-8000-000000000001'), clock);
    expectShape('context-evidence-ingest', 'ingestResult', result);
    expect(result).toMatchObject({ result: 'unchanged', status: 'present', evidenceId: stableId(`${s.ref}:evidence:bookmark`) });
    const [row] = await tx.select().from(schema.evidence).where(eq(schema.evidence.id, result.evidenceId));
    expect(row.lastConfirmedAt?.toISOString()).toBe('2026-11-03T00:00:00.000Z');
  }));

  it('stores a new row after an app start, returns the first result on resend, and rejects a reused key', () =>
    inRolledBackTransaction(async (tx) => {
      const request = bookmarks('00000000-0000-4000-8000-000000000002', { firstSinceAppStart: true });
      const first = await ingestEvidence(tx, user, request, clock);
      expect(first.result).toBe('created');
      const again = await ingestEvidence(tx, user, request, { now: () => new Date('2026-11-03T01:00:00.000Z') });
      expect(again).toEqual(first);
      const reused = { ...request, items: [item('HOME', 'home')] };
      await expect(ingestEvidence(tx, user, reused, clock).catch(code)).resolves.toBe('CONFLICT');
    }));

  it('decides confirmed absence and failures on the server', () => inRolledBackTransaction(async (tx) => {
    const empty = { ...item('HOME', 'home'), name: '', latitude: 0, longitude: 0, poiId: '', poiProvider: '' };
    const absent = await ingestEvidence(tx, user, bookmarks('00000000-0000-4000-8000-000000000003', { items: [empty] }), clock);
    expect(absent).toMatchObject({ status: 'confirmed_absent', result: 'created' });
    const failed = await ingestEvidence(tx, user, bookmarks('00000000-0000-4000-8000-000000000004',
      { outcome: 'fetch_failed', items: undefined, errorDetail: 'timeout after 5000 ms' }), clock);
    expect(failed.status).toBe('fetch_failed');
    const [row] = await tx.select().from(schema.evidence).where(eq(schema.evidence.id, failed.evidenceId));
    expect(row.errorDetail).toBe('timeout after 5000 ms');
    // A second failure is its own row with its own detail, not an "unchanged" copy of the first.
    const failedAgain = await ingestEvidence(tx, user, bookmarks('00000000-0000-4000-8000-000000000008',
      { outcome: 'fetch_failed', items: undefined, errorDetail: 'HTTP 503' }), clock);
    expect(failedAgain).toMatchObject({ status: 'fetch_failed', result: 'created' });
    expect(failedAgain.evidenceId).not.toBe(failed.evidenceId);
  }));

  it('stops using a removed office once an empty list arrives, and ignores failed fetches', () =>
    inRolledBackTransaction(async (tx) => {
      const registered = async () => (await readCommuteInput(tx, s.subjectRef, 'test', judgedAt)).registered;
      expect((await registered()).officePlaceId).toBeDefined();
      const empty = { ...item('OFFICE', 'office'), name: '', latitude: 0, longitude: 0, poiId: '', poiProvider: '' };
      const absent = await ingestEvidence(tx, user, bookmarks('00000000-0000-4000-8000-000000000009', { items: [empty] }), clock);
      expect(await registered()).toEqual({});
      await ingestEvidence(tx, user, bookmarks('00000000-0000-4000-8000-000000000010',
        { outcome: 'fetch_failed', items: undefined, errorDetail: 'timeout after 5000 ms' }), { now: () => new Date('2026-11-03T01:00:00.000Z') });
      expect(await registered()).toEqual({});
      expect(absent.status).toBe('confirmed_absent');
    }));

  it('stores a geofence exit as a visit and hides other users\' geofences', () => inRolledBackTransaction(async (tx) => {
    const result = await ingestEvidence(tx, user, homeExit('00000000-0000-4000-8000-000000000005'), clock);
    expectShape('context-evidence-ingest', 'ingestResult', result);
    const [visit] = await tx.select({ evidence: schema.evidence, visit: schema.visitObservation }).from(schema.evidence)
      .innerJoin(schema.visitObservation, eq(schema.visitObservation.evidenceId, schema.evidence.id))
      .where(eq(schema.evidence.id, result.evidenceId));
    expect(visit.visit.visitKind).toBe('geofence_exit');
    expect(visit.evidence).toMatchObject({ placeId: homePlaceId, dataMode: 'test', dataOrigin: 'emulator_live' });
    expect(visit.evidence.observedAt?.toISOString()).toBe('2026-11-02T23:05:00.000Z');
    await expect(ingestEvidence(tx, stranger, homeExit('00000000-0000-4000-8000-000000000006'), clock).catch(code))
      .resolves.toBe('NOT_FOUND');
    const vehicle = { ...homeExit('00000000-0000-4000-8000-000000000007'), dataOrigin: 'vehicle_live' as const };
    await expect(ingestEvidence(tx, user, vehicle, clock).catch(code)).resolves.toBe('INVALID_REQUEST');
  }));

  it('returns the judged proposal exactly as the draft example', () => inRolledBackTransaction(async (tx) => {
    const { proposalId } = await judged(tx);
    const list = await listProposals(tx, s.subjectRef);
    expectShape('context-routine-proposal', 'proposalList', list);
    const example = draftExamples('context-routine-proposal').valid.find((e: { name: string }) => e.name === 'list-with-timed-commute');
    expect(list).toEqual(example.value);
    await expect(getProposal(tx, stranger.userId, proposalId).catch(code)).resolves.toBe('NOT_FOUND');
  }));

  it('records an approval as pending, replays it, and blocks a second answer while it is processed', () =>
    inRolledBackTransaction(async (tx) => {
      const { proposalId: id } = await judged(tx);
      const request = { commandId: '00000000-0000-4000-8000-000000000011', version: 1, response: 'approved_modified' as const,
        modification: { departureLocalTime: '08:00', weekdays: [1, 2, 3, 4] } };
      const first = await respondToProposal(tx, user, id, request, clock);
      expectShape('context-proposal-response', 'responseResult', first);
      expect(first).toMatchObject({ proposalStatus: 'proposed', approval: { state: 'pending' } });
      // While the approval is processed the proposal leaves the waiting list but can still be opened.
      expect((await listProposals(tx, s.subjectRef)).proposals).toEqual([]);
      expect((await getProposal(tx, s.subjectRef, id)).status).toBe('proposed');
      expect(await respondToProposal(tx, user, id, request, clock)).toEqual(first);
      const other = { commandId: '00000000-0000-4000-8000-000000000012', version: 1, response: 'rejected' as const };
      await expect(respondToProposal(tx, user, id, other, clock).catch(code)).resolves.toBe('CONFLICT');
    }));

  it('rejects stale versions and unchanged edits, and closes the proposal on rejection', () =>
    inRolledBackTransaction(async (tx) => {
      const { proposalId: id } = await judged(tx);
      const answer = (n: number, extra: object) =>
        respondToProposal(tx, user, id, { commandId: `00000000-0000-4000-8000-00000000002${n}`, version: 1,
          response: 'rejected', ...extra }, clock).catch(code);
      await expect(answer(1, { version: 2 })).resolves.toBe('CONFLICT');
      await expect(answer(2, { response: 'approved_modified', modification: { departureLocalTime: '08:05' } }))
        .resolves.toBe('INVALID_REQUEST');
      const rejected = await answer(3, {});
      expect(rejected).toMatchObject({ proposalStatus: 'rejected', approval: null });
      expect((await listProposals(tx, s.subjectRef)).proposals).toEqual([]);
      await expect(answer(4, { response: 'postponed' })).resolves.toBe('CONFLICT');
    }));

  it('asks confirm proposals for a departure time and keeps edits only on modified approvals', () =>
    inRolledBackTransaction(async (tx) => {
      const { proposalId: id } = await judged(tx);
      await tx.update(schema.routineProposal).set({
        estimatedCondition: { kind: 'commute', weekdays: [1, 2, 3, 4, 5], departure: null, timeZone: 'Asia/Seoul' },
        checkItems: ['departure_time'],
      }).where(eq(schema.routineProposal.proposalId, id));
      const answer = (n: number, body: Omit<ResponseRequest, 'commandId' | 'version'>) =>
        respondToProposal(tx, user, id, { commandId: `00000000-0000-4000-8000-00000000003${n}`, version: 1, ...body }, clock)
          .catch(code);
      await expect(answer(1, { response: 'approved' })).resolves.toBe('INVALID_REQUEST');
      await expect(answer(2, { response: 'approved_modified', modification: { weekdays: [1, 2, 3] } }))
        .resolves.toBe('INVALID_REQUEST');
      await expect(answer(3, { response: 'postponed', modification: { departureLocalTime: '08:00' } }))
        .resolves.toBe('INVALID_REQUEST');
      const approved = await answer(4, { response: 'approved_modified', modification: { departureLocalTime: '08:30' } });
      expectShape('context-proposal-response', 'responseResult', approved);
      expect(approved).toMatchObject({ modification: { departureLocalTime: '08:30' }, approval: { state: 'pending' } });
    }));

  it('writes no new pattern rows once the proposal exists', () => inRolledBackTransaction(async (tx) => {
    const { proposalId } = await judged(tx);
    const patterns = async () => (await tx.select({ id: schema.personalPattern.id }).from(schema.personalPattern)).length;
    const before = await patterns();
    const later = new Date('2026-11-04T00:00:00+09:00');
    const saved = await saveCommuteDecision(tx, s.subjectRef, 'test',
      judgeCommute(await readCommuteInput(tx, s.subjectRef, 'test', later)));
    expect(saved).toMatchObject({ proposalId, proposalCreated: false });
    expect(await patterns()).toBe(before);
  }));
});
