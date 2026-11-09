// Seeing and controlling what was learned, on scenario S2 (car wash). Every test runs in a rolled-back transaction.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase, createPlaceService, createProposalService } from '../index';
import { runAccumulationJudgment } from '../accumulation/accumulation-store';
import { respondToProposal } from '../proposal/respond-to-proposal';
import type { Db, Principal } from '../runtime-types';
import { carWashScenario } from '../synthetic/core-scenarios';
import { coreJudgedAt, prepareCoreFlow } from '../testing/core-flow';
import { expectShape } from '../testing/draft-contracts';
import { recomputeTuning } from '../tuning/tuning-store';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = carWashScenario.subjectRef;
const user: Principal = { userId: subject, source: 'development' };
const DAY = 86_400_000;
const at = (days: number) => new Date(coreJudgedAt.getTime() + days * DAY);
const clockAt = (days: number) => ({ now: () => at(days) });
const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe.skipIf(!url)('learned places on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}
  async function inRolledBack(work: (tx: Db) => Promise<void>) {
    try { await resource.db.transaction(async (tx) => { await prepareCoreFlow(tx); await work(tx); throw new RolledBack(); }); }
    catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }
  const proposal = async (tx: Db) => (await tx.select().from(schema.routineProposal)
    .where(and(eq(schema.routineProposal.subjectRef, subject), eq(schema.routineProposal.routineKind, 'accumulation')))
    .orderBy(desc(schema.routineProposal.version)).limit(1))[0];
  const reject = async (tx: Db, n: number, day: number) => {
    const row = await proposal(tx);
    await respondToProposal(tx, user, row.proposalId, { commandId: key(n), version: row.version, response: 'rejected' }, clockAt(day));
    await recomputeTuning(tx, subject, at(day));
  };

  it('lists a place with its visits in the draft shape', () => inRolledBack(async (tx) => {
    const list = await createPlaceService(tx, clockAt(1)).list(subject);
    expectShape('context-learned-places', 'placeList', list);
    expect(list.places[0].visitCount).toBeGreaterThanOrEqual(4);
    expect(list.places[0].lastVisitAt).not.toBeNull();
  }));

  it('keeps others from seeing or changing a place', () => inRolledBack(async (tx) => {
    const service = createPlaceService(tx, clockAt(1));
    const row = await proposal(tx);
    expect((await service.list('someone-else')).places).toEqual([]);
    await expect(service.forget('someone-else', row.placeId as string)).rejects.toThrow('place not found');
  }));

  it('stops proposing from a place excluded from learning, and can resume', () => inRolledBack(async (tx) => {
    const service = createPlaceService(tx, clockAt(1));
    const row = await proposal(tx);
    expect(await service.setLearning(subject, row.placeId as string, true)).toEqual({ placeId: row.placeId, learningExcluded: true });
    await tx.delete(schema.proposalEvidence).where(eq(schema.proposalEvidence.proposalId, row.proposalId));
    await tx.delete(schema.routineProposal).where(eq(schema.routineProposal.proposalId, row.proposalId));
    expect(await runAccumulationJudgment(tx, subject, 'test', at(2))).toHaveLength(0);
    await service.setLearning(subject, row.placeId as string, false);
    expect(await runAccumulationJudgment(tx, subject, 'test', at(3))).toHaveLength(1);
  }));

  it('forgets a place: details erased, evidence stopped, visits gone, proposal withdrawn', () => inRolledBack(async (tx) => {
    const row = await proposal(tx);
    const placeId = row.placeId as string;
    expect(await createPlaceService(tx, clockAt(1)).forget(subject, placeId)).toEqual({ placeId, forgotten: true });
    const [place] = await tx.select().from(schema.place).where(eq(schema.place.id, placeId));
    expect(place).toMatchObject({ name: null, address: null, latitude: null, longitude: null, poiId: null });
    expect(place.usageStoppedAt).not.toBeNull();
    expect(await tx.select().from(schema.placeVisit).where(eq(schema.placeVisit.placeId, placeId))).toEqual([]);
    expect((await proposal(tx)).status).toBe('withdrawn');
    expect((await tx.select().from(schema.evidence).where(eq(schema.evidence.placeId, placeId))).every((e) => e.usageStoppedAt !== null)).toBe(true);
    expect((await tx.select().from(schema.geofence).where(eq(schema.geofence.placeId, placeId))).every((g) => g.removedAt !== null)).toBe(true);
    expect((await createPlaceService(tx, clockAt(2)).list(subject)).places.map((p) => p.placeId)).not.toContain(placeId);
  }));

  it('shows a hold and lets the user lift it so the proposal can return', () => inRolledBack(async (tx) => {
    await reject(tx, 1, 1);
    await runAccumulationJudgment(tx, subject, 'test', at(92));
    await reject(tx, 2, 93);
    const service = createPlaceService(tx, clockAt(94));
    const place = (await service.list(subject)).places.find((p) => p.holds.length);
    expect(place?.holds[0]).toMatchObject({ reason: 'rejected_twice', until: null });
    const row = await proposal(tx);
    expect(await service.release(user, row.proposalId)).toEqual({ proposalId: row.proposalId, released: true });
    expect((await service.list(subject)).places.flatMap((p) => p.holds)).toEqual([]);
    await runAccumulationJudgment(tx, subject, 'test', at(95));
    expect(await proposal(tx)).toMatchObject({ version: 3, status: 'proposed' });
  }));

  it('shows no more than today allows', () => inRolledBack(async (tx) => {
    const row = await proposal(tx);
    const proposals = createProposalService(tx, clockAt(1));
    expect((await proposals.list(subject, 'proposed')).proposals).toHaveLength(1);
    await respondToProposal(tx, user, row.proposalId, { commandId: key(1), version: 1, response: 'postponed' }, clockAt(1));
    await respondToProposal(tx, user, row.proposalId, { commandId: key(2), version: 1, response: 'postponed' }, clockAt(1));
    await tx.update(schema.routineProposal).set({ hiddenUntil: null }).where(eq(schema.routineProposal.proposalId, row.proposalId));
    expect((await proposals.list(subject, 'proposed')).proposals).toEqual([]);
    expect((await createProposalService(tx, clockAt(2)).list(subject, 'proposed')).proposals).toHaveLength(1);
  }));
});
