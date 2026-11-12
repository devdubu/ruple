// Reactions → tuning → later judgments, on scenario S2 (car wash). Every test runs in a transaction that is rolled
// back. Skipped without CONTEXT_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase, createProposalService } from '../index';
import { runAccumulationJudgment } from '../accumulation/accumulation-store';
import { deliverDue } from '../outbox/deliver-outbox';
import { FakeAutomation } from '../outbox/fake-automation';
import { listProposals } from '../proposal/read-proposals';
import { respondToProposal } from '../proposal/respond-to-proposal';
import type { Db, Principal } from '../runtime-types';
import { carWashScenario } from '../synthetic/core-scenarios';
import { coreJudgedAt, prepareCoreFlow } from '../testing/core-flow';
import { expectShape } from '../testing/draft-contracts';
import { recordRoutineReaction } from './record-routine-reaction';
import { recomputeTuning } from './tuning-store';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = carWashScenario.subjectRef;
const user: Principal = { userId: subject, source: 'development' };
const DAY = 86_400_000;
const at = (days: number) => new Date(coreJudgedAt.getTime() + days * DAY);
const clockAt = (days: number) => ({ now: () => at(days) });
const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe.skipIf(!url)('reactions shape later proposals on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function inRolledBackTransaction(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => { await prepareCoreFlow(tx); await work(tx); throw new RolledBack(); });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }
  const latest = async (tx: Db) => (await tx.select().from(schema.routineProposal)
    .where(and(eq(schema.routineProposal.subjectRef, subject), eq(schema.routineProposal.routineKind, 'accumulation')))
    .orderBy(desc(schema.routineProposal.version)).limit(1))[0];
  const answer = async (tx: Db, n: number, day: number, response: 'rejected' | 'postponed' | 'approved') => {
    const row = await latest(tx);
    await respondToProposal(tx, user, row.proposalId, { commandId: key(n), version: row.version, response }, clockAt(day));
  };
  const judge = (tx: Db, day: number) => runAccumulationJudgment(tx, subject, 'test', at(day));

  it('brings a rejected car wash back after two of its intervals, as a new version', () => inRolledBackTransaction(async (tx) => {
    const intervalDays = ((await latest(tx)).estimatedCondition as { intervalDays: number }).intervalDays;
    await answer(tx, 1, 1, 'rejected');
    await judge(tx, 1 + intervalDays * 2 - 1);
    expect(await latest(tx)).toMatchObject({ version: 1, status: 'rejected' });
    await judge(tx, 1 + intervalDays * 2);
    expect(await latest(tx)).toMatchObject({ version: 2, status: 'proposed' });
  }));

  it('never brings back a proposal rejected twice', () => inRolledBackTransaction(async (tx) => {
    await answer(tx, 1, 1, 'rejected');
    await judge(tx, 92);
    await answer(tx, 2, 93, 'rejected');
    await judge(tx, 2000);
    expect(await latest(tx)).toMatchObject({ version: 2, status: 'rejected' });
    const [tuning] = await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.subjectRef, subject));
    expect(tuning).toMatchObject({ blocked: true, reason: 'rejected_twice', rejectCount: 2 });
  }));

  it('hides longer on the second "not this time" in a row', () => inRolledBackTransaction(async (tx) => {
    await answer(tx, 1, 1, 'postponed');
    expect((await listProposals(tx, subject, 'proposed', at(30))).proposals).toHaveLength(0);
    expect((await listProposals(tx, subject, 'proposed', at(32))).proposals).toHaveLength(1);
    await answer(tx, 2, 32, 'postponed');
    expect((await listProposals(tx, subject, 'proposed', at(100))).proposals).toHaveLength(0);
    expect((await listProposals(tx, subject, 'proposed', at(123))).proposals).toHaveLength(1);
  }));

  async function approved(tx: Db) {
    await answer(tx, 1, 1, 'approved');
    await deliverDue(tx, new FakeAutomation('succeed'), clockAt(1));
    const row = await latest(tx);
    expect(row.status).toBe('approved');
    return row;
  }

  it('offers a deleted routine again only after 180 days', () => inRolledBackTransaction(async (tx) => {
    const row = await approved(tx);
    const request = { eventId: key(9), routineId: row.approvedRoutineRef as string, reaction: 'routine_deleted' as const,
      occurredAt: at(5).toISOString() };
    expect((await recordRoutineReaction(tx, user, request, clockAt(5))).matched).toBe(true);
    await judge(tx, 100);
    expect(await latest(tx)).toMatchObject({ version: 1, status: 'approved' });
    await judge(tx, 186);
    expect(await latest(tx)).toMatchObject({ version: 2, status: 'proposed' });
  }));

  it('keeps a resent reaction once and refuses the same key with other content', () => inRolledBackTransaction(async (tx) => {
    const row = await approved(tx);
    const request = { eventId: key(9), routineId: row.approvedRoutineRef as string, reaction: 'execution_skipped' as const,
      occurredAt: at(5).toISOString() };
    const first = await recordRoutineReaction(tx, user, request, clockAt(5));
    expect(await recordRoutineReaction(tx, user, request, clockAt(6))).toEqual(first);
    await expect(recordRoutineReaction(tx, user, { ...request, reaction: 'alert_snoozed' }, clockAt(6))).rejects.toThrow();
    const [tuning] = await recomputeTuning(tx, subject, at(6)).then(() =>
      tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.proposalId, row.proposalId)));
    expect(tuning.skipStreak).toBe(1);
  }));

  it('matches the draft contract and ignores a routine that came from no proposal', () => inRolledBackTransaction(async (tx) => {
    const request = { eventId: key(9), routineId: key(77), reaction: 'routine_deleted' as const, occurredAt: at(5).toISOString() };
    expectShape('context-routine-reaction', 'reactionRequest', request);
    const result = await recordRoutineReaction(tx, user, request, clockAt(5));
    expectShape('context-routine-reaction', 'reactionResult', result);
    expect(result.matched).toBe(false);
  }));

  it('updates the tuning as soon as the user answers through the service', () => inRolledBackTransaction(async (tx) => {
    const row = await latest(tx);
    await createProposalService(tx, clockAt(1)).respond(user, row.proposalId, { commandId: key(1), version: 1, response: 'rejected' });
    const [tuning] = await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.proposalId, row.proposalId));
    expect(tuning).toMatchObject({ reason: 'rejected', rejectCount: 1 });
  }));

  it('gives the same rows when recalculated', () => inRolledBackTransaction(async (tx) => {
    await answer(tx, 1, 1, 'rejected');
    await recomputeTuning(tx, subject, at(2));
    const first = await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.subjectRef, subject));
    await recomputeTuning(tx, subject, at(2));
    expect(await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.subjectRef, subject))).toEqual(first);
  }));
});
