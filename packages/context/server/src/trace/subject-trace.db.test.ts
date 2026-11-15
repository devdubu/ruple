// Reading one user's track A side from the database, on scenario S2 (car wash). Runs in a rolled-back transaction;
// skipped without CONTEXT_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import { deliverDue } from '../outbox/deliver-outbox';
import { FakeAutomation } from '../outbox/fake-automation';
import { respondToProposal } from '../proposal/respond-to-proposal';
import type { Db, Principal } from '../runtime-types';
import { carWashScenario } from '../synthetic/core-scenarios';
import { coreJudgedAt, prepareCoreFlow } from '../testing/core-flow';
import { recordRoutineReaction } from '../tuning/record-routine-reaction';
import { compareSides, readContextSide, renderTrace } from './subject-trace';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = carWashScenario.subjectRef;
const user: Principal = { userId: subject, source: 'development' };
const clockAt = (days: number) => ({ now: () => new Date(coreJudgedAt.getTime() + days * 86_400_000) });
const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe.skipIf(!url)('one user traced from the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });

  class RolledBack extends Error {}
  async function inRolledBackTransaction(work: (tx: Db) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => { await prepareCoreFlow(tx); await work(tx); throw new RolledBack(); });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }

  it('follows an approved proposal to its routine and the reactions track B sent back', () => inRolledBackTransaction(async (tx) => {
    const [proposal] = await tx.select().from(schema.routineProposal)
      .where(and(eq(schema.routineProposal.subjectRef, subject), eq(schema.routineProposal.routineKind, 'accumulation')));
    await respondToProposal(tx, user, proposal.proposalId, { commandId: key(1), version: proposal.version, response: 'approved' }, clockAt(1));
    await deliverDue(tx, new FakeAutomation('succeed'), clockAt(1));
    const [approved] = await tx.select().from(schema.routineProposal)
      .where(eq(schema.routineProposal.proposalId, proposal.proposalId));
    const routineId = approved.approvedRoutineRef as string;
    await recordRoutineReaction(tx, user, { eventId: key(2), routineId, routineVersion: 1, reaction: 'execution_succeeded',
      occurredAt: clockAt(3).now().toISOString() }, clockAt(3));

    const a = await readContextSide(tx, subject);
    expect(a.evidence.reduce((sum, e) => sum + e.count, 0)).toBeGreaterThan(0);
    expect(a.evidence.every((e) => e.origin === 'synthetic_seed' || e.kind === 'user_feedback')).toBe(true);
    expect(a.visits).toBeGreaterThan(0);
    const traced = a.proposals.find((p) => p.proposalId === proposal.proposalId);
    expect(traced).toMatchObject({ status: 'approved', routineRef: routineId, routineVersion: '1', placeName: '합성 세차장' });
    expect(traced?.evidence.primary).toBeGreaterThan(0);
    expect(traced?.responses).toEqual([expect.objectContaining({ response: 'approved', approvalState: 'succeeded' })]);
    expect(a.reactions).toEqual([expect.objectContaining({ routineRef: routineId, kind: 'execution_succeeded' })]);
    expect(a.outbox).toEqual([expect.objectContaining({ eventType: 'routine_approval_requested', status: 'delivered' })]);

    const b = { reachable: true as const,
      routines: [{ id: routineId, name: '손세차', status: 'active', source: 'proposal', version: 1,
        schedule: { type: 'once', at: '2026-11-20T01:00:00.000Z' }, nextRunAt: '2026-11-20T01:00:00.000Z' }],
      executions: [{ id: 'e-1', routineId, routineVersion: 1, dueAt: '2026-11-04T01:00:00.000Z', status: 'succeeded',
        snoozeCount: 0, cancelReason: null }] };
    const findings = compareSides(a, b);
    expect(findings.filter((f) => f.level === 'mismatch')).toEqual([]);
    expect(renderTrace(a, b, findings, clockAt(4).now())).toContain('| B 실행 | 성공 1 |');
  }));
});
