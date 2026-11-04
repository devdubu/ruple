import { and, desc, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { stableId } from '../ids';
import { COMMUTE_METHOD_VERSION, commuteRule, type CommuteDecision, type CommuteInput, type VisitInput } from './judge-commute';

type Db = NodePgDatabase<typeof schema>;
type DataMode = 'test' | 'real';
const WEEKDAYS = [1, 2, 3, 4, 5];
const TIME_ZONE = 'Asia/Seoul';

const usable = (dataMode: DataMode, subjectRef: string) => and(
  eq(schema.evidence.subjectRef, subjectRef), eq(schema.evidence.dataMode, dataMode),
  eq(schema.evidence.status, 'present'), eq(schema.evidence.usageScope, 'allowed'), isNull(schema.evidence.usageStoppedAt),
);

/** Reads the judgment input for one subject: latest registered places and observed visits. */
export async function readCommuteInput(db: Db, subjectRef: string, dataMode: DataMode, now: Date): Promise<CommuteInput> {
  const [bookmark] = await db.select().from(schema.evidence)
    .where(and(usable(dataMode, subjectRef), eq(schema.evidence.kind, 'bookmark_list')))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  const registered: CommuteInput['registered'] = {};
  if (bookmark) {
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

/** Saves the pattern and proposal for a decision. Returns the IDs written (existing rows are kept). */
export async function saveCommuteDecision(db: Db, subjectRef: string, dataMode: DataMode, decision: CommuteDecision) {
  if (decision.outcome === 'observing' || !decision.placeId) return {};
  const placeId = decision.placeId;
  const now = decision.windowEnd;
  const usedIds = decision.days.flatMap((d) => [d.arrivalEvidenceId, d.departureEvidenceId].filter(Boolean) as string[]);
  const registrationIds = decision.evidenceIds.filter((id) => !usedIds.includes(id));
  const timed = decision.outcome === 'timed_proposal';

  return db.transaction(async (tx) => {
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

    // 1st prototype: one proposal per subject and place, version 1 only (Share/db/tables.md).
    const proposalId = stableId(`proposal:${subjectRef}:commute:${placeId}`);
    const inserted = await tx.insert(schema.routineProposal).values({
      proposalId, version: 1, subjectRef, dataMode, proposalType: 'movement', placeId, patternId,
      estimatedCondition: { kind: 'commute', weekdays: WEEKDAYS, departure: decision.departure ?? null, timeZone: TIME_ZONE },
      checkItems: timed ? ['departure_time', 'weekdays'] : ['departure_time'],
      explanation: explanation(decision), status: 'proposed', includesSynthetic: decision.includesSynthetic, createdAt: now,
    }).onConflictDoNothing().returning({ proposalId: schema.routineProposal.proposalId });
    if (inserted.length) {
      await tx.insert(schema.proposalEvidence).values([
        ...registrationIds.map((evidenceId) => ({ proposalId, version: 1, evidenceId, role: timed ? 'supporting' : 'primary' })),
        ...usedIds.map((evidenceId) => ({ proposalId, version: 1, evidenceId, role: 'primary' })),
      ]).onConflictDoNothing();
    }
    return { patternId, proposalId, proposalCreated: inserted.length > 0 };
  });
}
