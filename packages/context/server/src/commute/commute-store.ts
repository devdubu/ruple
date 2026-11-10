import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import { stableId } from '../ids';
import type { DataMode, Db } from '../runtime-types';
import { proposalSlot, recomputeTuning } from '../tuning/tuning-store';
import { COMMUTE_METHOD_VERSION, commuteRule, judgeCommute, type CommuteDecision, type CommuteInput, type VisitInput } from './judge-commute';

const WEEKDAYS = [1, 2, 3, 4, 5];
const TIME_ZONE = 'Asia/Seoul';

const allowed = (dataMode: DataMode, subjectRef: string) => and(
  eq(schema.evidence.subjectRef, subjectRef), eq(schema.evidence.dataMode, dataMode),
  eq(schema.evidence.usageScope, 'allowed'), isNull(schema.evidence.usageStoppedAt),
);
const usable = (dataMode: DataMode, subjectRef: string) =>
  and(allowed(dataMode, subjectRef), eq(schema.evidence.status, 'present'));

/** Reads the judgment input for one subject: latest registered places and observed visits. */
export async function readCommuteInput(db: Db, subjectRef: string, dataMode: DataMode, now: Date): Promise<CommuteInput> {
  // The latest known list wins, including an empty one (the user removed the places).
  // Failed or unsupported fetches say nothing about the list, so they are skipped.
  const [bookmark] = await db.select().from(schema.evidence)
    .where(and(allowed(dataMode, subjectRef), eq(schema.evidence.kind, 'bookmark_list'),
      inArray(schema.evidence.status, ['present', 'confirmed_absent'])))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  const registered: CommuteInput['registered'] = {};
  if (bookmark?.status === 'present') {
    const items = await db.select().from(schema.placeListItem).where(eq(schema.placeListItem.evidenceId, bookmark.id));
    registered.evidenceId = bookmark.id;
    registered.synthetic = bookmark.dataOrigin === 'synthetic_seed';
    registered.homePlaceId = items.find((i) => i.category === 'HOME' && i.hasContent)?.placeId ?? undefined;
    registered.officePlaceId = items.find((i) => i.category === 'OFFICE' && i.hasContent)?.placeId ?? undefined;
  }

  const rows = await db.select({ evidence: schema.evidence, visit: schema.visitObservation })
    .from(schema.evidence)
    .innerJoin(schema.visitObservation, eq(schema.visitObservation.evidenceId, schema.evidence.id))
    .where(and(usable(dataMode, subjectRef), eq(schema.evidence.kind, 'visit')));
  const visits: VisitInput[] = rows
    .filter((r) => r.evidence.placeId)
    .map((r) => ({
      evidenceId: r.evidence.id,
      placeId: r.evidence.placeId as string,
      kind: r.visit.visitKind as VisitInput['kind'],
      // Time order rule: observed time, then device receive time, then server receive time.
      at: r.evidence.observedAt ?? r.evidence.deviceReceivedAt ?? r.evidence.receivedAt,
      tripDurationS: r.visit.tripDurationS,
      synthetic: r.evidence.dataOrigin === 'synthetic_seed',
    }));
  return { now, registered, visits };
}

function explanation(decision: CommuteDecision): string {
  if (decision.outcome === 'timed_proposal') {
    return `최근 4주 평일 ${decision.observedDays}일 중 ${decision.matchedDays}일, ${decision.departure} 전후(±${commuteRule.toleranceMin}분)에 출발했습니다.`;
  }
  return decision.observedDays > 0
    ? `등록한 회사로 ${decision.observedDays}일 이동했지만 출발 시각이 일정하지 않아 확인이 필요합니다.`
    : '등록한 회사가 있어 출근 시각을 확인하려고 합니다.';
}

/**
 * Saves the pattern and proposal for a decision. Returns the IDs written (existing rows are kept).
 * One proposal per subject and place. Once it exists, later judgments write nothing unless the user's reactions
 * allow a new version (proposalSlot), so no pattern row is left without a proposal.
 */
export async function saveCommuteDecision(db: Db, subjectRef: string, dataMode: DataMode, decision: CommuteDecision) {
  if (decision.outcome === 'observing' || !decision.placeId) return {};
  const placeId = decision.placeId;
  const now = decision.windowEnd;
  const usedIds = decision.days.flatMap((d) => [d.arrivalEvidenceId, d.departureEvidenceId].filter(Boolean) as string[]);
  const registrationIds = decision.evidenceIds.filter((id) => !usedIds.includes(id));
  const timed = decision.outcome === 'timed_proposal';
  const proposalId = stableId(`proposal:${subjectRef}:commute:${placeId}`);

  return db.transaction(async (tx) => {
    const [target] = await tx.select().from(schema.place).where(eq(schema.place.id, placeId));
    if (target?.learningExcludedAt || target?.usageStoppedAt) return {};
    const slot = await proposalSlot(tx, proposalId, now, { from: 'confirm', to: timed ? 'timed' : 'confirm' });
    if (!slot.write) return { patternId: slot.patternId ?? undefined, proposalId, proposalCreated: false };
    const { version } = slot;

    let patternId: string | undefined;
    if (decision.observedDays > 0) {
      patternId = stableId(`pattern:${subjectRef}:commute_departure:${placeId}:${now.toISOString()}:${COMMUTE_METHOD_VERSION}`);
      await tx.insert(schema.personalPattern).values({
        id: patternId, subjectRef, dataMode, patternKind: 'commute_departure', placeId,
        windowStart: decision.windowStart, windowEnd: decision.windowEnd, evidenceCount: usedIds.length,
        estimate: { departure: decision.departure ?? null, weekdays: WEEKDAYS, timeZone: TIME_ZONE,
          toleranceMin: commuteRule.toleranceMin },
        uncertainty: { observedDays: decision.observedDays, timedDays: decision.timedDays,
          matchedDays: decision.matchedDays, requiredDays: decision.requiredDays, confidence: decision.confidence ?? null },
        methodVersion: COMMUTE_METHOD_VERSION, includesSynthetic: decision.includesSynthetic, computedAt: now,
      }).onConflictDoNothing();
      if (usedIds.length) {
        await tx.insert(schema.patternEvidence).values(usedIds.map((evidenceId) => ({ patternId: patternId as string, evidenceId })))
          .onConflictDoNothing();
      }
    }

    const inserted = await tx.insert(schema.routineProposal).values({
      proposalId, version, subjectRef, dataMode, proposalType: 'movement', routineKind: 'commute',
      mode: timed ? 'timed' : 'confirm', confidenceLevel: timed ? decision.confidence ?? null : null, placeId, patternId,
      estimatedCondition: { kind: 'commute', weekdays: slot.userValue?.weekdays ?? WEEKDAYS,
        departure: slot.userValue?.departureLocalTime ?? decision.departure ?? null, timeZone: TIME_ZONE },
      checkItems: timed ? ['departure_time', 'weekdays'] : ['departure_time'],
      explanation: explanation(decision), explanationSource: 'template', status: 'proposed', includesSynthetic: decision.includesSynthetic, createdAt: now,
    }).onConflictDoNothing().returning({ proposalId: schema.routineProposal.proposalId });
    if (inserted.length) {
      await tx.insert(schema.proposalEvidence).values([
        ...registrationIds.map((evidenceId) => ({ proposalId, version, evidenceId, role: timed ? 'supporting' : 'primary' })),
        ...usedIds.map((evidenceId) => ({ proposalId, version, evidenceId, role: 'primary' })),
      ]).onConflictDoNothing();
    }
    return { patternId, proposalId, proposalCreated: inserted.length > 0 };
  });
}

/** Reads, judges and saves the subject's commute proposal, after bringing the reaction results up to date. */
export async function runCommuteJudgment(db: Db, subjectRef: string, dataMode: DataMode, now: Date) {
  await recomputeTuning(db, subjectRef, now);
  const decision = judgeCommute(await readCommuteInput(db, subjectRef, dataMode, now));
  return { decision, saved: await saveCommuteDecision(db, subjectRef, dataMode, decision) };
}
