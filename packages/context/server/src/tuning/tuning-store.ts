import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Modification } from '../proposal/conditions';
import type { Db } from '../runtime-types';
import { deriveTuning, isSuppressed, TUNING_METHOD_VERSION, type Reaction, type ReactionKind } from './derive-tuning';

/** Every reaction of the subject that can be tied to a proposal. */
export async function readReactions(db: Db, subjectRef: string): Promise<Reaction[]> {
  const answered = await db.select({ response: schema.proposalResponse, condition: schema.routineProposal.estimatedCondition })
    .from(schema.proposalResponse)
    .innerJoin(schema.routineProposal, and(eq(schema.routineProposal.proposalId, schema.proposalResponse.proposalId),
      eq(schema.routineProposal.version, schema.proposalResponse.version)))
    .where(eq(schema.proposalResponse.subjectRef, subjectRef));
  const responses = answered.map((a) => ({ ...a.response, condition: a.condition }));
  const adjustments = await db.select({ proposalId: schema.routineProposal.proposalId, condition: schema.routineProposal.estimatedCondition })
    .from(schema.routineProposal).where(and(eq(schema.routineProposal.subjectRef, subjectRef), eq(schema.routineProposal.mode, 'adjust')));
  const baseOf = new Map(adjustments.map((a) => [a.proposalId, (a.condition as { adjustment: { baseProposalId: string } }).adjustment.baseProposalId]));
  const routines = await db.select({ proposalId: schema.routineProposal.proposalId, routineRef: schema.routineProposal.approvedRoutineRef,
    condition: schema.routineProposal.estimatedCondition })
    .from(schema.routineProposal)
    .where(and(eq(schema.routineProposal.subjectRef, subjectRef), isNotNull(schema.routineProposal.approvedRoutineRef)));
  const proposalOf = new Map(routines.map((r) => [r.routineRef as string, r.proposalId]));
  // The approved condition a routine reaction (such as a deletion) is about.
  const conditionOf = new Map(routines.map((r) => [r.routineRef as string, r.condition]));
  const feedback = await db.select({ evidence: schema.evidence, feedback: schema.userFeedback }).from(schema.userFeedback)
    .innerJoin(schema.evidence, eq(schema.evidence.id, schema.userFeedback.evidenceId))
    .where(and(eq(schema.evidence.subjectRef, subjectRef), inArray(schema.userFeedback.targetKind, ['routine', 'proposal']),
      eq(schema.evidence.status, 'present'), isNull(schema.evidence.usageStoppedAt)));
  return [
    ...responses.map((r): Reaction => ({ proposalId: r.proposalId, at: r.respondedAt, kind: r.response as ReactionKind,
      modification: r.modification, condition: r.condition })),
    ...responses.flatMap((r): Reaction[] => {
      const base = baseOf.get(r.proposalId);
      return base && r.response !== 'postponed' ? [{ proposalId: base, at: r.respondedAt, kind: 'adjustment_answered' }] : [];
    }),
    ...feedback.flatMap(({ evidence, feedback: f }): Reaction[] => {
      const proposalId = f.targetKind === 'proposal' ? f.targetRef : proposalOf.get(f.targetRef);
      return proposalId ? [{ proposalId, at: evidence.observedAt ?? evidence.receivedAt, kind: f.feedbackKind as ReactionKind,
        condition: f.targetKind === 'routine' ? conditionOf.get(f.targetRef) : undefined }] : [];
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
 * back as a new version only after its hold ends, or, after a first rejection, as soon as `changedFrom` says what the
 * records now suggest is clearly different from what was turned down. Without a recalculated tuning row nothing is
 * written, so a stale table can never bring a rejected proposal back.
 */
/**
 * `upgrade.stale` says the waiting card has the same mode but lacks what the records now support (a confirm card
 * without "when you leave home"), so it gives way too.
 */
export async function proposalSlot(tx: Db, proposalId: string, now: Date,
  upgrade?: { from: 'confirm' | 'ask'; to: string; stale?: (condition: unknown) => boolean },
  changedFrom?: (rejectedCondition: unknown) => boolean) {
  const [latest] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, proposalId))
    .orderBy(desc(schema.routineProposal.version)).limit(1);
  if (!latest) return { write: true as const, version: 1, patternId: null, userValue: null, early: false };
  // A card that could only ask gives way to a real proposal once the records can support one, unless the user is
  // already answering it or has put it off.
  if (upgrade && latest.status === 'proposed' && latest.mode === upgrade.from
    && (upgrade.to !== upgrade.from || Boolean(upgrade.stale?.(latest.estimatedCondition))) && !(latest.hiddenUntil && latest.hiddenUntil > now)) {
    const answering = await tx.select({ id: schema.proposalResponse.id }).from(schema.proposalResponse)
      .where(and(eq(schema.proposalResponse.proposalId, proposalId), eq(schema.proposalResponse.version, latest.version),
        inArray(schema.proposalResponse.approvalState, ['pending', 'unknown']))).limit(1);
    if (!answering.length) {
      await tx.update(schema.routineProposal).set({ status: 'superseded' })
        .where(and(eq(schema.routineProposal.proposalId, proposalId), eq(schema.routineProposal.version, latest.version)));
      return { write: true as const, version: latest.version + 1, patternId: latest.patternId, userValue: null, early: false };
    }
  }
  const [tuning] = await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.proposalId, proposalId));
  const holdOver = tuning && !isSuppressed(tuning, now)
    && (latest.status === 'rejected' || (latest.status === 'approved' && tuning.reason === 'routine_deleted'));
  // Only a first rejection gives way early; a second one, a deletion or turning it off stays with the user.
  const changedEarly = tuning?.reason === 'rejected' && latest.status === 'rejected' && Boolean(changedFrom?.(latest.estimatedCondition));
  const canReturn = holdOver || changedEarly;
  return canReturn
    // A value the user set when approving comes back with the proposal, ahead of what the records now suggest.
    ? { write: true as const, version: latest.version + 1, patternId: latest.patternId, userValue: (tuning?.userValue ?? null) as Modification | null,
      early: !holdOver }
    : { write: false as const, version: latest.version, patternId: latest.patternId };
}
