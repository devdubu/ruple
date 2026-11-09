import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from '../runtime-types';
import { deriveTuning, isSuppressed, TUNING_METHOD_VERSION, type Reaction, type ReactionKind } from './derive-tuning';

/** Every reaction of the subject that can be tied to a proposal. */
export async function readReactions(db: Db, subjectRef: string): Promise<Reaction[]> {
  const responses = await db.select().from(schema.proposalResponse).where(eq(schema.proposalResponse.subjectRef, subjectRef));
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
export async function proposalSlot(tx: Db, proposalId: string, now: Date) {
  const [latest] = await tx.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, proposalId))
    .orderBy(desc(schema.routineProposal.version)).limit(1);
  if (!latest) return { write: true as const, version: 1, patternId: null };
  const [tuning] = await tx.select().from(schema.routineTuning).where(eq(schema.routineTuning.proposalId, proposalId));
  const canReturn = tuning && !isSuppressed(tuning, now)
    && (latest.status === 'rejected' || (latest.status === 'approved' && tuning.reason === 'routine_deleted'));
  return canReturn
    ? { write: true as const, version: latest.version + 1, patternId: latest.patternId }
    : { write: false as const, version: latest.version, patternId: latest.patternId };
}
