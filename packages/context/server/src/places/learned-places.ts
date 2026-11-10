// What the user can see and control about what was learned. Follows contracts/drafts/context-learned-places (unreviewed draft).
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import { type Clock, ContextError, type Db, type Principal } from '../runtime-types';
import { isSuppressed } from '../tuning/derive-tuning';
import { recomputeTuning } from '../tuning/tuning-store';

export interface LearnedPlace {
  placeId: string;
  name: string | null;
  address: string | null;
  category: string | null;
  source: string;
  sensitive: boolean;
  learningExcluded: boolean;
  visitCount: number;
  lastVisitAt: string | null;
  holds: { proposalId: string; routineKind: string; reason: string; until: string | null }[];
}

export async function listLearnedPlaces(db: Db, subjectRef: string, now: Date): Promise<{ places: LearnedPlace[] }> {
  const places = await db.select().from(schema.place)
    .where(and(eq(schema.place.subjectRef, subjectRef), isNull(schema.place.usageStoppedAt)));
  if (!places.length) return { places: [] };
  const ids = places.map((p) => p.id);
  const visits = await db.select({ placeId: schema.placeVisit.placeId, arrivedAt: schema.placeVisit.arrivedAt }).from(schema.placeVisit)
    .where(inArray(schema.placeVisit.placeId, ids));
  const proposals = await db.selectDistinct({ proposalId: schema.routineProposal.proposalId, placeId: schema.routineProposal.placeId,
    routineKind: schema.routineProposal.routineKind }).from(schema.routineProposal).where(inArray(schema.routineProposal.placeId, ids));
  const tunings = await db.select().from(schema.routineTuning).where(eq(schema.routineTuning.subjectRef, subjectRef));
  const tuningOf = new Map(tunings.map((t) => [t.proposalId, t]));

  return { places: places.map((p) => {
    const mine = visits.filter((v) => v.placeId === p.id).map((v) => v.arrivedAt.getTime());
    return {
      placeId: p.id, name: p.name, address: p.address, category: p.category, source: p.placeSource, sensitive: p.sensitive,
      learningExcluded: p.learningExcludedAt !== null, visitCount: mine.length,
      lastVisitAt: mine.length ? new Date(Math.max(...mine)).toISOString() : null,
      holds: proposals.filter((x) => x.placeId === p.id).flatMap((x) => {
        const tuning = tuningOf.get(x.proposalId);
        return tuning?.reason && isSuppressed(tuning, now)
          ? [{ proposalId: x.proposalId, routineKind: x.routineKind, reason: tuning.reason, until: tuning.suppressedUntil?.toISOString() ?? null }]
          : [];
      }),
    };
  }).sort((a, b) => (b.lastVisitAt ?? '').localeCompare(a.lastVisitAt ?? '')) };
}

async function ownPlace(tx: Db, subjectRef: string, placeId: string) {
  const [place] = await tx.select().from(schema.place).where(and(eq(schema.place.id, placeId),
    eq(schema.place.subjectRef, subjectRef), isNull(schema.place.usageStoppedAt)));
  if (!place) throw new ContextError('NOT_FOUND', 'place not found');
  return place;
}

/** Keeps the place but stops learning from it. Applying the same value again changes nothing. */
export async function setLearningExcluded(db: Db, subjectRef: string, placeId: string, excluded: boolean, clock: Clock) {
  return db.transaction(async (tx) => {
    const place = await ownPlace(tx, subjectRef, placeId);
    if ((place.learningExcludedAt !== null) !== excluded) {
      await tx.update(schema.place).set({ learningExcludedAt: excluded ? clock.now() : null }).where(eq(schema.place.id, placeId));
    }
    return { placeId, learningExcluded: excluded };
  });
}

/**
 * Forgets a place: its name, address and position are erased, its observations stop being used, its visits are removed,
 * its zone is no longer watched and its waiting proposals are withdrawn. The row stays only so old references hold.
 * A routine already approved lives in track B and is not touched here.
 */
export async function forgetPlace(db: Db, subjectRef: string, placeId: string, clock: Clock) {
  return db.transaction(async (tx) => {
    await ownPlace(tx, subjectRef, placeId);
    const now = clock.now();
    const visitIds = tx.select({ id: schema.placeVisit.id }).from(schema.placeVisit).where(eq(schema.placeVisit.placeId, placeId));
    await tx.delete(schema.placeVisitEvidence).where(inArray(schema.placeVisitEvidence.visitId, visitIds));
    await tx.delete(schema.placeVisit).where(eq(schema.placeVisit.placeId, placeId));
    await tx.update(schema.evidence).set({ usageStoppedAt: now })
      .where(and(eq(schema.evidence.placeId, placeId), isNull(schema.evidence.usageStoppedAt)));
    await tx.update(schema.geofence).set({ removedAt: now }).where(and(eq(schema.geofence.placeId, placeId), isNull(schema.geofence.removedAt)));
    await tx.update(schema.routineProposal).set({ status: 'withdrawn' })
      .where(and(eq(schema.routineProposal.placeId, placeId), eq(schema.routineProposal.status, 'proposed')));
    await tx.update(schema.routineProposal).set({ explanation: null, explanationSource: null }).where(eq(schema.routineProposal.placeId, placeId));
    await tx.update(schema.place).set({ usageStoppedAt: now, name: null, address: null, latitude: null, longitude: null,
      poiId: null, poiSubId: null, poiProvider: null }).where(eq(schema.place.id, placeId));
    return { placeId, forgotten: true };
  });
}

/** Lifts a hold the user caused by turning a proposal down. Later judgments may then offer it again. */
export async function releaseProposalHold(db: Db, principal: Principal, proposalId: string, clock: Clock) {
  const subjectRef = principal.userId;
  const [proposal] = await db.select().from(schema.routineProposal)
    .where(and(eq(schema.routineProposal.subjectRef, subjectRef), eq(schema.routineProposal.proposalId, proposalId)))
    .orderBy(desc(schema.routineProposal.version)).limit(1);
  if (!proposal) throw new ContextError('NOT_FOUND', 'proposal not found');
  const now = clock.now();
  const evidenceId = randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(schema.evidence).values({
      id: evidenceId, subjectRef, deviceRef: principal.deviceId ?? null, dataMode: proposal.dataMode, dataOrigin: 'user_input',
      usageScope: 'allowed', kind: 'user_feedback', source: 'user', basis: 'user_confirmed', status: 'present',
      placeId: proposal.placeId, receivedAt: now, observedAt: now,
    });
    await tx.insert(schema.userFeedback).values({ evidenceId, feedbackKind: 'proposal_released', targetKind: 'proposal', targetRef: proposalId });
  });
  await recomputeTuning(db, subjectRef, now);
  return { proposalId, released: true };
}
