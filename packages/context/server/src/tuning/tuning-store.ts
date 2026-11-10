import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Modification } from '../proposal/conditions';
import type { Db } from '../runtime-types';
import { deriveTuning, isSuppressed, TUNING_METHOD_VERSION, type Reaction, type ReactionKind } from './derive-tuning';

/** Every reaction of the subject that can be tied to a proposal. */
export async function readReactions(db: Db, subjectRef: string): Promise<Reaction[]> {
  const responses = await db.select().from(schema.proposalResponse).where(eq(schema.proposalResponse.subjectRef, subjectRef));
  const adjustments = await db.select({ proposalId: schema.routineProposal.proposalId, condition: schema.routineProposal.estimatedCondition })
    .from(schema.routineProposal).where(and(eq(schema.routineProposal.subjectRef, subjectRef), eq(schema.routineProposal.mode, 'adjust')));
  const baseOf = new Map(adjustments.map((a) => [a.proposalId, (a.condition as { adjustment: { baseProposalId: string } }).adjustment.baseProposalId]));
  const routines = await db.select({ proposalId: schema.routineProposal.proposalId, routineRef: schema.routineProposal.approvedRoutineRef })
    .from(schema.routineProposal)
    .where(and(eq(schema.routineProposal.subjectRef, subjectRef), isNotNull(schema.routineProposal.approvedRoutineRef)));
  const proposalOf = new Map(routines.map((r) => [r.routineRef as string, r.proposalId]));
  const feedback = await db.select({ evidence: schema.evidence, feedback: schema.userFeedback }).from(schema.userFeedback)
    .innerJoin(schema.evidence, eq(schema.evidence.id, schema.userFeedback.evidenceId))
    .where(and(eq(schema.evidence.subjectRef, subjectRef), inArray(schema.userFeedback.targetKind, ['routine', 'proposal']),
      eq(schema.evidence.status, 'present'), isNull(schema.evidence.usageStoppedAt)));
  return [
    ...responses.map((r): Reaction => ({ proposalId: r.proposalId, at: r.respondedAt, kind: r.response as ReactionKind,
      modification: r.modification })),
    ...responses.flatMap((r): Reaction[] => {
      const base = baseOf.get(r.proposalId);
      return base && r.response !== 'postponed' ? [{ proposalId: base, at: r.respondedAt, kind: 'adjustment_answered' }] : [];
    }),
    ...feedback.flatMap(({ evidence, feedback: f }): Reaction[] => {
      const proposalId = f.targetKind === 'proposal' ? f.targetRef : proposalOf.get(f.targetRef);
      return proposalId ? [{ proposalId, at: evidence.observedAt ?? evidence.receivedAt, kind: f.feedbackKind as ReactionKind }] : [];
    }),
  ];
}

/** Rebuilds the subject's rows from their reactions. Running it again gives the same rows. */
export async function recomputeTuning(db: Db, subjectRef: string, now: Date) {
  const derived = deriveTuning(await readReactions(db, subjectRef));
  return db.transaction(async (tx) => {
    await tx.delete(schema.routineTuning).where(eq(schema.routineTuning.subjectRef, subjectRef));
    if (!derived.length) return derived;
    const modes = await tx.selectDistinct({ proposalId: schema.routineProposal.proposalId, dataMode: schema.routineProposal.dataMode })
      .from(schema.routineProposal).where(inArray(schema.routineProposal.proposalId, derived.map((t) => t.proposalId)));
    const modeOf = new Map(modes.map((m) => [m.proposalId, m.dataMode]));
    await tx.insert(schema.routineTuning).values(derived.map((t) => ({
      ...t, subjectRef, dataMode: modeOf.get(t.proposalId) as string, methodVersion: TUNING_METHOD_VERSION, computedAt: now,
    })));
    return derived;
  });
}

/**
 * Decides whether a judgment may write this proposal, and at which version. A proposal the user turned down comes
 * back as a new version only after its hold ends. Without a recalculated tuning row nothing is written, so a stale
 * table can never bring a rejected proposal back.
 */
export async function proposalSlot(tx: Db, proposalId: string, now: Date, upgrade?: { from: 'confirm' | 'ask'; to: string }) {
  const [latest] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, proposalId))
    .orderBy(desc(schema.routineProposal.version)).limit(1);
  if (!latest) return { write: true as const, version: 1, patternId: null, userValue: null };
  // A card that could only ask gives way to a real proposal once the records can support one, unless the user is
  // already answering it or has put it off.
  if (upgrade && latest.status === 'proposed' && latest.mode === upgrade.from && upgrade.to !== upgrade.from && !(latest.hiddenUntil && latest.hiddenUntil > now)) {
    const answering = await tx.select({ id: schema.proposalResponse.id }).from(schema.proposalResponse)
      .where(and(eq(schema.proposalResponse.proposalId, proposalId), eq(schema.proposalResponse.version, latest.version),
        inArray(schema.proposalResponse.approvalState, ['pending', 'unknown']))).limit(1);
    if (!answering.length) {
      await tx.update(schema.routineProposal).set({ status: 'superseded' })
        .where(and(eq(schema.routineProposal.proposalId, proposalId), eq(schema.routineProposal.version, latest.version)));
      return { write: true as const, version: latest.version + 1, patternId: latest.patternId, userValue: null };
    }
  }
  const [tuning] = await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.proposalId, proposalId));
  const canReturn = tuning && !isSuppressed(tuning, now)
    && (latest.status === 'rejected' || (latest.status === 'approved' && tuning.reason === 'routine_deleted'));
  return canReturn
    // A value the user set when approving comes back with the proposal, ahead of what the records now suggest.
    ? { write: true as const, version: latest.version + 1, patternId: latest.patternId, userValue: (tuning?.userValue ?? null) as Modification | null }
    : { write: false as const, version: latest.version, patternId: latest.patternId };
}
