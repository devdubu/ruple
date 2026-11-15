// "When you leave home" from judgment to the request track B receives, on the local database (2026-11-13).
// Every test runs in a rolled-back transaction. Skipped without CONTEXT_DATABASE_URL.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { createDatabase } from '../index';
import type { ApprovalRequestPayload } from '../outbox/events';
import { listProposals } from '../proposal/read-proposals';
import { respondToProposal } from '../proposal/respond-to-proposal';
import type { Db, Principal } from '../runtime-types';
import { buildCommuteScenario, commuteScenario, seoulTime } from '../synthetic/commute-scenario';
import { loadScenario } from '../synthetic/load';
import { clearSubjects } from '../testing/clear-subjects';
import { expectShape } from '../testing/draft-contracts';
import { runCommuteJudgment } from './commute-store';

const url = process.env.CONTEXT_DATABASE_URL;
const subject = commuteScenario.subjectRef;
const user: Principal = { userId: subject, source: 'development' };
const judgedAt = new Date('2026-11-02T00:00:00+09:00');
const common = { subjectRef: subject, dataMode: 'test', dataOrigin: 'synthetic_seed', usageScope: 'allowed', source: 'fused_location', basis: 'observed', status: 'present' };
const DAYS = ['12', '13', '14', '15', '16', '19', '20', '21', '22', '26', '27', '28', '29', '30'].map((d) => `2026-10-${d}`);
const TIMES = ['08:00', '09:40', '08:30', '09:10', '08:50', '09:50', '08:10', '09:20', '08:40', '09:30', '08:20', '09:00', '09:45', '08:35'];
const on = { leaving: true };

describe.skipIf(!url)('leaving home on the local database', () => {
  let resource: ReturnType<typeof createDatabase>;
  beforeAll(() => { resource = createDatabase(url as string); });
  afterAll(async () => { await resource?.close(); });
  class RolledBack extends Error {}

  /** The commute scenario's places, with its regular trips replaced by a flexible worker's. */
  async function flexibleWorker(run: (tx: Db, homeId: string) => Promise<void>) {
    try {
      await resource.db.transaction(async (tx) => {
        await clearSubjects(tx, [subject]);
        await loadScenario(tx, buildCommuteScenario());
        const visits = await tx.select({ id: schema.evidence.id }).from(schema.evidence)
          .where(and(eq(schema.evidence.subjectRef, subject), eq(schema.evidence.kind, 'visit')));
        const ids = visits.map((v) => v.id);
        await tx.delete(schema.visitObservation).where(inArray(schema.visitObservation.evidenceId, ids));
        await tx.delete(schema.evidence).where(inArray(schema.evidence.id, ids));
        const places = await tx.select().from(schema.place).where(eq(schema.place.subjectRef, subject));
        const id = (name: string) => places.find((p) => p.name === name)?.id as string;
        const zone = async (kind: 'geofence_exit' | 'geofence_enter', placeId: string, at: Date) => {
          const evidenceId = randomUUID();
          await tx.insert(schema.evidence).values({ ...common, id: evidenceId, kind: 'visit', placeId, receivedAt: at, observedAt: at });
          await tx.insert(schema.visitObservation).values({ evidenceId, visitKind: kind, placeLink: 'direct' });
        };
        for (const [i, date] of DAYS.entries()) {
          await zone('geofence_exit', id(commuteScenario.home.name), seoulTime(date, TIMES[i]));
          await zone('geofence_enter', id(commuteScenario.office.name), seoulTime(date, TIMES[i], 35));
        }
        await run(tx, id(commuteScenario.home.name));
        throw new RolledBack();
      });
    } catch (error) { if (!(error instanceof RolledBack)) throw error; }
  }
  const versions = async (tx: Db, proposalId: string) => tx.select().from(schema.routineProposal)
    .where(eq(schema.routineProposal.proposalId, proposalId)).orderBy(desc(schema.routineProposal.version));

  it('shows the card and sends track B the leaving-home condition when approved as it is', async () => {
    await flexibleWorker(async (tx, homeId) => {
      await runCommuteJudgment(tx, subject, 'test', judgedAt, on);
      const list = await listProposals(tx, subject);
      expectShape('context-routine-proposal', 'proposalList', list);
      const [card] = list.proposals;
      expect(card).toMatchObject({ routineKind: 'commute', mode: 'confirm',
        condition: { departureLocalTime: null, leaving: { placeId: homeId, between: ['07:30', '10:20'] } } });
      expect(card.explanation.text).toBe('최근 4주 평일 14일 중 14일 집에서 출발했고, 출발 시각은 08:00~09:50 사이에서 날마다 달랐습니다. '
        + '시각 대신 07:30~10:20 사이에 집에서 나설 때 챙길 수 있습니다.');

      await respondToProposal(tx, user, card.proposalId, { commandId: randomUUID(), version: card.version, response: 'approved' },
        { now: () => judgedAt });
      const [event] = await tx.select().from(schema.outboxEvent).where(eq(schema.outboxEvent.subjectRef, subject));
      const payload = event.payload as ApprovalRequestPayload;
      expectShape('context-routine-approval-request', 'approvalRequest', payload);
      expect(payload.condition).toEqual({ kind: 'commute', weekdays: [1, 2, 3, 4, 5], departureLocalTime: null, timeZone: 'Asia/Seoul',
        when: { metric: 'left_place', placeId: homeId, weekdays: [1, 2, 3, 4, 5], between: ['07:30', '10:20'] } });
    });
  });

  it('with the switch off keeps the plain confirm card, which still needs a time', async () => {
    await flexibleWorker(async (tx) => {
      await runCommuteJudgment(tx, subject, 'test', judgedAt);
      const [card] = (await listProposals(tx, subject)).proposals;
      expect(card.condition).not.toHaveProperty('leaving');
      await expect(respondToProposal(tx, user, card.proposalId, { commandId: randomUUID(), version: card.version, response: 'approved' },
        { now: () => judgedAt })).rejects.toThrow('need a departure time');
    });
  });

  it('replaces a waiting plain confirm card once the switch is on, and only once', async () => {
    await flexibleWorker(async (tx) => {
      await runCommuteJudgment(tx, subject, 'test', judgedAt);
      const [plain] = (await listProposals(tx, subject)).proposals;
      await runCommuteJudgment(tx, subject, 'test', new Date(judgedAt.getTime() + 60_000), on);
      await runCommuteJudgment(tx, subject, 'test', new Date(judgedAt.getTime() + 120_000), on);
      const rows = await versions(tx, plain.proposalId);
      expect(rows.map((r) => [r.version, r.status])).toEqual([[2, 'proposed'], [1, 'superseded']]);
      expect(rows[0].estimatedCondition).toHaveProperty('leaving');
    });
  });

  it('a time the user gives instead registers an ordinary weekly routine', async () => {
    await flexibleWorker(async (tx) => {
      await runCommuteJudgment(tx, subject, 'test', judgedAt, on);
      const [card] = (await listProposals(tx, subject)).proposals;
      await respondToProposal(tx, user, card.proposalId, { commandId: randomUUID(), version: card.version, response: 'approved_modified',
        modification: { departureLocalTime: '08:45' } }, { now: () => judgedAt });
      const [event] = await tx.select().from(schema.outboxEvent).where(eq(schema.outboxEvent.subjectRef, subject));
      const payload = event.payload as ApprovalRequestPayload;
      expectShape('context-routine-approval-request', 'approvalRequest', payload);
      expect(payload.condition).toEqual({ kind: 'commute', weekdays: [1, 2, 3, 4, 5], departureLocalTime: '08:45', timeZone: 'Asia/Seoul' });
    });
  });
});
