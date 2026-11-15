import { and, desc, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import * as schema from '../db/schema';
import { stableId } from '../ids';
import { conditionChanged, type Modification, type ProposalCondition } from '../proposal/conditions';
import type { DataMode, Db } from '../runtime-types';
import { proposalSlot, recomputeTuning } from '../tuning/tuning-store';
import {
  ACCUMULATION_METHOD_VERSION, accumulationRule, judgeAccumulation, type AccumulationInput,
  type Decision, type MaintenanceAnswerInput, type MaintenanceDecision,
} from './judge-accumulation';

const TIME_ZONE = 'Asia/Seoul';

const usable = (subjectRef: string, dataMode: DataMode) => and(
  eq(schema.evidence.subjectRef, subjectRef), eq(schema.evidence.dataMode, dataMode),
  eq(schema.evidence.usageScope, 'allowed'), isNull(schema.evidence.usageStoppedAt),
  eq(schema.evidence.status, 'present'),
);
const timeOf = (e: typeof schema.evidence.$inferSelect) => e.observedAt ?? e.deviceReceivedAt ?? e.receivedAt;

export async function readAccumulationInput(db: Db, subjectRef: string, dataMode: DataMode, now: Date):
  Promise<AccumulationInput & { bookmarkEvidenceId: string | null }> {
  const placeRows = await db.select().from(schema.place).where(and(eq(schema.place.subjectRef, subjectRef),
    eq(schema.place.dataMode, dataMode), isNull(schema.place.usageStoppedAt)));

  // Registration comes from the latest bookmark list; a failed fetch says nothing, so it is skipped.
  const [bookmark] = await db.select().from(schema.evidence)
    .where(and(eq(schema.evidence.subjectRef, subjectRef), eq(schema.evidence.dataMode, dataMode),
      eq(schema.evidence.usageScope, 'allowed'), isNull(schema.evidence.usageStoppedAt),
      eq(schema.evidence.kind, 'bookmark_list'), inArray(schema.evidence.status, ['present', 'confirmed_absent'])))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  const items = bookmark?.status === 'present'
    ? await db.select().from(schema.placeListItem).where(eq(schema.placeListItem.evidenceId, bookmark.id))
    : [];
  const slot = new Map(items.filter((i) => i.hasContent && i.placeId).map((i) => [i.placeId as string, i.category]));

  const visits = await db.select().from(schema.placeVisit)
    .where(and(eq(schema.placeVisit.subjectRef, subjectRef), eq(schema.placeVisit.dataMode, dataMode)));

  // Current answers only: a row that another row replaces is no longer the answer.
  const replacing = alias(schema.userDeclaration, 'replacing');
  const answerRows = await db.select({ evidence: schema.evidence, answer: schema.userDeclaration })
    .from(schema.evidence)
    .innerJoin(schema.userDeclaration, eq(schema.userDeclaration.evidenceId, schema.evidence.id))
    .where(and(usable(subjectRef, dataMode), eq(schema.evidence.kind, 'user_declaration'),
      eq(schema.userDeclaration.declarationKey, 'maintenance_item_done'),
      notExists(db.select().from(replacing).where(eq(replacing.replacesEvidenceId, schema.evidence.id)))));

  const odometerRows = await db.select({ evidence: schema.evidence, reading: schema.vehicleStateReading })
    .from(schema.evidence)
    .innerJoin(schema.vehicleStateReading, eq(schema.vehicleStateReading.evidenceId, schema.evidence.id))
    .where(and(usable(subjectRef, dataMode), eq(schema.evidence.kind, 'vehicle_state'),
      eq(schema.vehicleStateReading.metric, 'odometer_km')));

  return {
    now,
    bookmarkEvidenceId: bookmark?.status === 'present' ? bookmark.id : null,
    places: placeRows.map((p) => ({
      placeId: p.id, name: p.name, category: p.category, sensitive: p.sensitive,
      learningExcluded: p.learningExcludedAt !== null, registered: slot.has(p.id),
      registeredSlot: (slot.get(p.id) ?? null) as AccumulationInput['places'][number]['registeredSlot'],
    })),
    visits: visits.map((v) => ({
      visitId: v.id, placeId: v.placeId, arrivedAt: v.arrivedAt, departedAt: v.departedAt, synthetic: v.includesSynthetic, vehicleRef: v.vehicleRef,
    })),
    answers: answerRows.filter((r) => r.answer.placeVisitId).map((r) => ({
      evidenceId: r.evidence.id, visitId: r.answer.placeVisitId as string, at: timeOf(r.evidence),
      item: r.answer.valueText as MaintenanceAnswerInput['item'], synthetic: r.evidence.dataOrigin === 'synthetic_seed',
    })),
    odometer: odometerRows.filter((r) => r.reading.valueNumber !== null).map((r) => ({
      evidenceId: r.evidence.id, at: timeOf(r.evidence), km: r.reading.valueNumber as number,
      synthetic: r.evidence.dataOrigin === 'synthetic_seed', vehicleRef: r.evidence.vehicleRef,
    })),
  };
}

// ── Card text (D6 tone: facts and "usual", no judgment such as "late") ─

const seoulParts = (d: Date) => {
  const s = new Date(d.getTime() + 9 * 3_600_000);
  return { y: s.getUTCFullYear(), m: s.getUTCMonth() + 1, d: s.getUTCDate() };
};
const dayText = (d: Date, now: Date) => {
  const p = seoulParts(d);
  return `${p.y === seoulParts(now).y ? '' : `${p.y}년 `}${p.m}월 ${p.d}일`;
};
const monthText = (d: Date, now: Date) => {
  const p = seoulParts(d);
  return `${p.y === seoulParts(now).y ? '' : `${p.y}년 `}${p.m}월`;
};
export const intervalText = (days: number) => (days < 60 ? `${Math.round(days / 7)}주` : `${Math.round(days / 30)}달`);
const km = (n: number) => Math.round(n).toLocaleString('en-US');
/** Odometer readings are shown like the instrument cluster: whole kilometres, not rounded up. */
const odometerKm = (n: number) => Math.floor(n).toLocaleString('en-US');

export function explain(decision: Decision, now: Date): string {
  const name = decision.placeName ?? '이곳';
  if (decision.routineKind === 'maintenance') {
    const rule = `기준(${km(decision.thresholdKm)}km/${decision.thresholdMonths}개월 중 먼저 오는 쪽)`;
    const since = decision.baselineOdometer && decision.kmSinceBaseline !== null
      ? `지난 정비(${dayText(decision.baselineAt, now)}, ${odometerKm(decision.baselineOdometer.km)}km) 뒤 ${km(decision.kmSinceBaseline)}km를 달렸어요.`
      : `지난 정비는 ${dayText(decision.baselineAt, now)}이에요.`;
    return `${since} ${rule}으로 보면 다음 엔진오일 교체는 ${monthText(decision.nextDueAt, now)}쯤이에요. 챙겨 드릴까요? `
      + `출처: ${decision.source}`;
  }
  const last = dayText(decision.lastVisitAt, now);
  if (decision.mode === 'propose') {
    return `${name}에 보통 ${intervalText(decision.recordedIntervalDays as number)}쯤마다 오셨어요`
      + `(내 기록 기준 ${decision.visitCount}회). 마지막 방문은 ${last}이에요. 이 간격으로 챙겨 드릴까요?`;
  }
  if (decision.recordedIntervalDays !== null) {
    return `${name}에 ${intervalText(decision.recordedIntervalDays)}쯤마다 오셨어요(기록 ${decision.visitCount}회). `
      + '이 간격으로 챙겨 드릴까요?';
  }
  return `${name}, 마지막 방문은 ${last}이에요. 챙겨 드릴까요? 얼마마다 가시는지 골라 주세요.`;
}

// ── Saving ───────────────────────────────────────────────────────────────

export function proposalIdFor(subjectRef: string, decision: Decision) {
  const item = decision.routineKind === 'maintenance' ? `:${decision.item}` : '';
  return stableId(`proposal:${subjectRef}:${decision.routineKind}:${decision.placeId}${item}`);
}

/** km values are kept to 0.1 km so float noise (7299.800000000003) does not reach the screen or track B. */
const tenth = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

function condition(decision: Decision, userValue: Modification | null) {
  if (decision.routineKind === 'maintenance') {
    return {
      kind: 'maintenance', item: decision.item, visitId: decision.visitId, baselineAt: decision.baselineAt.toISOString(),
      baselineOdometerKm: decision.baselineOdometer?.km ?? null, kmSinceBaseline: tenth(decision.kmSinceBaseline),
      dailyKm: tenth(decision.dailyKm), thresholdKm: decision.thresholdKm, thresholdMonths: decision.thresholdMonths,
      thresholdSource: decision.thresholdSource, source: decision.source,
      dueByKmAt: decision.dueByKmAt?.toISOString() ?? null, dueByTimeAt: decision.dueByTimeAt.toISOString(),
      nextDueAt: decision.nextDueAt.toISOString(), timeZone: TIME_ZONE,
    };
  }
  // A value the user set before wins over what the records now suggest.
  const userDays = userValue?.intervalDays;
  return {
    kind: 'accumulation', intervalDays: userDays ?? decision.recordedIntervalDays, thresholdSource: userDays ? 'user' : decision.thresholdSource,
    lastVisitId: decision.lastVisitId, lastVisitAt: decision.lastVisitAt.toISOString(),
    nextDueAt: userDays ? new Date(decision.lastVisitAt.getTime() + userDays * 86_400_000).toISOString() : decision.nextDueAt?.toISOString() ?? null,
    visitCount: decision.visitCount, intervalsDays: decision.intervalsDays,
    choicesDays: decision.mode === 'ask' ? accumulationRule.askChoicesDays : null, timeZone: TIME_ZONE,
  };
}

/** Evidence behind the visits: arrival and navigation intent observations. */
async function visitEvidenceIds(tx: Db, visitIds: string[]) {
  if (!visitIds.length) return [];
  const rows = await tx.select({ evidenceId: schema.placeVisitEvidence.evidenceId }).from(schema.placeVisitEvidence)
    .where(and(inArray(schema.placeVisitEvidence.visitId, visitIds),
      inArray(schema.placeVisitEvidence.role, ['arrival', 'intent'])));
  return [...new Set(rows.map((r) => r.evidenceId))];
}

/**
 * Saves the pattern and proposal for a decision. Like the commute slice, once the proposal exists later judgments
 * write nothing unless the user's reactions allow a new version (proposalSlot).
 */
export async function saveAccumulationDecision(db: Db, subjectRef: string, dataMode: DataMode, decision: Decision,
  now: Date, bookmarkEvidenceId: string | null) {
  const proposalId = proposalIdFor(subjectRef, decision);
  return db.transaction(async (tx) => {
    // Two judgments of the same subject at once take turns here, so the second sees the first proposal (review #8).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`accumulation-proposal:${proposalId}`}, 0))`);
    const candidate = condition(decision, null) as ProposalCondition;
    const slot = await proposalSlot(tx, proposalId, now, { from: 'ask', to: decision.mode },
      (rejected) => conditionChanged(rejected, candidate));
    if (!slot.write) return { proposalId, proposalCreated: false };
    const { version } = slot;

    const visitIds = decision.routineKind === 'maintenance' ? [decision.visitId] : decision.visitIds;
    const visitEvidence = await visitEvidenceIds(tx, visitIds);
    let patternId: string | undefined;
    let patternEvidence: string[] = [];
    if (decision.routineKind === 'accumulation' && decision.recordedIntervalDays !== null) {
      patternId = stableId(`pattern:${subjectRef}:visit_cycle:${decision.placeId}:${now.toISOString()}:${ACCUMULATION_METHOD_VERSION}`);
      patternEvidence = visitEvidence;
      await tx.insert(schema.personalPattern).values({
        id: patternId, subjectRef, dataMode, patternKind: 'visit_cycle', placeId: decision.placeId,
        windowStart: decision.firstVisitAt,
        windowEnd: now, evidenceCount: decision.visitCount,
        estimate: { intervalDays: decision.recordedIntervalDays, intervalsDays: decision.intervalsDays,
          lastVisitAt: decision.lastVisitAt.toISOString() },
        uncertainty: { visitCount: decision.visitCount, tolerance: accumulationRule.tolerance },
        methodVersion: ACCUMULATION_METHOD_VERSION, includesSynthetic: decision.includesSynthetic, computedAt: now,
      });
    }
    if (decision.routineKind === 'maintenance' && decision.dailyKm !== null) {
      // One pattern per place: each shop's estimate starts from its own visit (review #6).
      patternId = stableId(`pattern:${subjectRef}:daily_distance:${decision.placeId}:${now.toISOString()}:${ACCUMULATION_METHOD_VERSION}`);
      patternEvidence = decision.dailyKmEvidenceIds;
      await tx.insert(schema.personalPattern).values({
        id: patternId, subjectRef, dataMode, patternKind: 'daily_distance', placeId: decision.placeId,
        windowStart: (await odometerTimes(tx, decision.dailyKmEvidenceIds))[0] ?? now, windowEnd: now,
        evidenceCount: decision.dailyKmEvidenceIds.length, estimate: { kmPerDay: decision.dailyKm },
        uncertainty: null, methodVersion: ACCUMULATION_METHOD_VERSION, includesSynthetic: decision.includesSynthetic,
        computedAt: now,
      }).onConflictDoNothing();
    }
    if (patternId && patternEvidence.length) {
      await tx.insert(schema.patternEvidence).values(patternEvidence.map((evidenceId) => ({ patternId: patternId as string, evidenceId })))
        .onConflictDoNothing();
    }

    const maintenance = decision.routineKind === 'maintenance' ? decision as MaintenanceDecision : null;
    await tx.insert(schema.routineProposal).values({
      proposalId, version, subjectRef, dataMode,
      proposalType: maintenance ? 'state' : 'movement', routineKind: decision.routineKind, mode: decision.mode,
      placeId: decision.placeId, stateTarget: maintenance ? 'engine_oil' : null, patternId,
      estimatedCondition: condition(decision, slot.early ? null : slot.userValue), checkItems: maintenance ? ['threshold'] : ['interval_days'],
      explanation: explain(decision, now), explanationSource: 'template', status: 'proposed',
      includesSynthetic: decision.includesSynthetic, createdAt: now,
    });
    const links = [
      ...visitEvidence.map((evidenceId) => ({ evidenceId, role: 'primary' })),
      ...(maintenance ? [{ evidenceId: maintenance.answerEvidenceId, role: 'primary' }] : []),
      ...(maintenance ? [maintenance.baselineOdometer?.evidenceId, ...maintenance.dailyKmEvidenceIds] : [])
        .filter((id): id is string => Boolean(id)).map((evidenceId) => ({ evidenceId, role: 'supporting' })),
      ...(decision.routineKind === 'accumulation' && decision.registered && bookmarkEvidenceId
        ? [{ evidenceId: bookmarkEvidenceId, role: 'supporting' }] : []),
    ];
    const unique = [...new Map(links.map((l) => [l.evidenceId, l])).values()];
    if (unique.length) {
      await tx.insert(schema.proposalEvidence).values(unique.map((l) => ({ proposalId, version, ...l })))
        .onConflictDoNothing();
    }
    return { proposalId, patternId, proposalCreated: true };
  });
}

async function odometerTimes(tx: Db, evidenceIds: string[]) {
  if (!evidenceIds.length) return [];
  const rows = await tx.select().from(schema.evidence).where(inArray(schema.evidence.id, evidenceIds));
  return rows.map(timeOf).sort((a, b) => a.getTime() - b.getTime());
}

/** Reads, judges and saves the subject's accumulation and maintenance proposals. */
export async function runAccumulationJudgment(db: Db, subjectRef: string, dataMode: DataMode, now: Date) {
  await recomputeTuning(db, subjectRef, now);
  const input = await readAccumulationInput(db, subjectRef, dataMode, now);
  const decisions = judgeAccumulation(input);
  const saved = [];
  for (const decision of decisions) {
    saved.push({ decision, explanation: explain(decision, now),
      ...(await saveAccumulationDecision(db, subjectRef, dataMode, decision, now, input.bookmarkEvidenceId)) });
  }
  return saved;
}
