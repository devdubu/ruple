// Offers to change an approved routine when the user's own behaviour has moved away from it (mode `adjust`).
// An adjustment has its own proposal ID, so turning it down leaves the approved routine and its holds untouched.
import { and, desc, eq, gt, inArray, ne } from 'drizzle-orm';
import { bundleVisits } from '../accumulation/judge-accumulation';
import { intervalText } from '../accumulation/accumulation-store';
import { readCommuteInput } from '../commute/commute-store';
import { collectCommuteDays, formatMinutes } from '../commute/judge-commute';
import * as schema from '../db/schema';
import { stableId } from '../ids';
import { approvedCondition, type AccumulationCondition, type AdjustmentNote, type CommuteCondition, type Modification, type ProposalCondition } from '../proposal/conditions';
import type { DataMode, Db } from '../runtime-types';
import { commuteDrift, intervalDrift, stretchedInterval } from './adjustment-rules';
import { isSuppressed } from './derive-tuning';

type ProposalRow = typeof schema.routineProposal.$inferSelect;
type TuningRow = typeof schema.routineTuning.$inferSelect;
const DAY = 86_400_000;
const REASONS = ['approved', 'approved_modified'];
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export const adjustmentIdFor = (subjectRef: string, baseProposalId: string) => stableId(`proposal:${subjectRef}:adjust:${baseProposalId}`);

interface Suggestion<C extends ProposalCondition> { condition: C; note: AdjustmentNote; explanation: string; evidenceIds: string[]; checkItem: string }

/** What is in force now: the newest approved adjustment, or else the routine as first approved. */
async function currentApproval(db: Db, base: ProposalRow, adjustmentId: string) {
  const answered = await db.select({ row: schema.routineProposal, response: schema.proposalResponse }).from(schema.routineProposal)
    .innerJoin(schema.proposalResponse, and(eq(schema.proposalResponse.proposalId, schema.routineProposal.proposalId),
      eq(schema.proposalResponse.version, schema.routineProposal.version)))
    .where(and(inArray(schema.routineProposal.proposalId, [base.proposalId, adjustmentId]), eq(schema.routineProposal.status, 'approved'),
      inArray(schema.proposalResponse.response, REASONS), eq(schema.proposalResponse.approvalState, 'succeeded')))
    .orderBy(desc(schema.proposalResponse.respondedAt)).limit(1);
  if (!answered.length) return null;
  const { row, response } = answered[0];
  return { condition: approvedCondition(row.estimatedCondition as ProposalCondition, response.modification as Modification | null), approvedAt: response.respondedAt };
}

async function suggestCommute(db: Db, base: ProposalRow, current: CommuteCondition, approvedAt: Date, tuning: TuningRow | undefined, now: Date): Promise<Suggestion<CommuteCondition> | null> {
  const from = { departure: current.departure };
  const common = { baseProposalId: base.proposalId, from };
  if (current.departure && base.placeId) {
    const { visits } = await readCommuteInput(db, base.subjectRef, base.dataMode as DataMode, now);
    const days = collectCommuteDays(visits.filter((v) => v.at > approvedAt && v.at <= now), base.placeId)
      .filter((d) => d.departureMin !== undefined).sort((a, b) => a.date.localeCompare(b.date));
    const drift = commuteDrift(days.map((d) => d.departureMin as number), minutesOf(current.departure));
    if (drift) {
      const departure = formatMinutes(drift.departureMin);
      return {
        condition: { ...current, departure, adjustment: { ...common, reason: 'drift', observed: drift.observedDays } },
        note: { ...common, reason: 'drift', observed: drift.observedDays }, checkItem: 'departure_time',
        evidenceIds: days.slice(-drift.observedDays).flatMap((d) => [d.arrivalEvidenceId, d.departureEvidenceId].filter(Boolean) as string[]),
        explanation: `${current.departure}로 승인하셨는데 최근 ${drift.observedDays}일은 ${departure}쯤 출발하셨어요. 출발 시각을 바꿀까요?`,
      };
    }
  }
  if (tuning?.adjustment !== 'repeated_skips' && tuning?.adjustment !== 'repeated_snoozes') return null;
  const observed = tuning.adjustment === 'repeated_skips' ? tuning.skipStreak : tuning.snoozeCount;
  const note: AdjustmentNote = { ...common, reason: tuning.adjustment, observed };
  return { condition: { ...current, adjustment: note }, note, evidenceIds: [], checkItem: 'departure_time',
    explanation: `최근 출근 루틴을 ${observed}번 ${tuning.adjustment === 'repeated_skips' ? '건너뛰셨어요' : '미루셨어요'}. 시각이나 요일을 고칠까요?` };
}

async function suggestAccumulation(db: Db, base: ProposalRow, current: AccumulationCondition, approvedAt: Date, tuning: TuningRow | undefined, now: Date): Promise<Suggestion<AccumulationCondition> | null> {
  if (current.intervalDays === null || !base.placeId) return null;
  const visits = await db.select().from(schema.placeVisit).where(and(eq(schema.placeVisit.subjectRef, base.subjectRef),
    eq(schema.placeVisit.dataMode, base.dataMode), eq(schema.placeVisit.placeId, base.placeId)));
  const bundles = bundleVisits(visits.filter((v) => v.arrivedAt <= now).map((v) => ({ visitId: v.id, placeId: v.placeId, arrivedAt: v.arrivedAt, departedAt: v.departedAt, synthetic: v.includesSynthetic })));
  const arrivals = bundles.map((b) => b[0].arrivedAt);
  const last = bundles[bundles.length - 1]?.[0];
  if (!last) return null;
  const intervals = arrivals.slice(1).flatMap((at, i) => (at > approvedAt ? [Math.round((at.getTime() - arrivals[i].getTime()) / DAY)] : []));
  const from = { intervalDays: current.intervalDays };
  const common = { baseProposalId: base.proposalId, from };
  const build = (intervalDays: number, note: AdjustmentNote, explanation: string, evidenceIds: string[]): Suggestion<AccumulationCondition> => ({
    condition: { ...current, intervalDays, thresholdSource: 'history', lastVisitId: last.visitId, lastVisitAt: last.arrivedAt.toISOString(),
      nextDueAt: new Date(last.arrivedAt.getTime() + intervalDays * DAY).toISOString(), choicesDays: null, visitCount: bundles.length, intervalsDays: intervals, adjustment: note },
    note, explanation, evidenceIds, checkItem: 'interval_days',
  });
  const drift = intervalDrift(intervals, current.intervalDays);
  if (drift) {
    const ids = bundles.slice(-drift.observed).map((b) => b[0].visitId);
    const links = await db.select({ evidenceId: schema.placeVisitEvidence.evidenceId }).from(schema.placeVisitEvidence).where(inArray(schema.placeVisitEvidence.visitId, ids));
    return build(drift.intervalDays, { ...common, reason: 'drift', observed: drift.observed },
      `${intervalText(current.intervalDays)}마다로 승인하셨는데 최근에는 ${intervalText(drift.intervalDays)}마다 오셨어요. 간격을 바꿀까요?`, links.map((l) => l.evidenceId));
  }
  if (tuning?.adjustment !== 'repeated_skips' && tuning?.adjustment !== 'repeated_snoozes') return null;
  const longer = stretchedInterval(current.intervalDays);
  if (!longer) return null;
  const observed = tuning.adjustment === 'repeated_skips' ? tuning.skipStreak : tuning.snoozeCount;
  return build(longer, { ...common, reason: tuning.adjustment, observed },
    `이 알림을 최근 ${observed}번 ${tuning.adjustment === 'repeated_skips' ? '건너뛰셨어요' : '미루셨어요'}. 간격을 ${intervalText(longer)}로 늘릴까요?`, []);
}

/** Writes a new version only when no adjustment is waiting and an earlier refusal's hold has ended. */
async function save(db: Db, base: ProposalRow, adjustmentId: string, suggestion: Suggestion<ProposalCondition>, now: Date, tuning: TuningRow | undefined) {
  const [latest] = await db.select().from(schema.routineProposal).where(eq(schema.routineProposal.proposalId, adjustmentId))
    .orderBy(desc(schema.routineProposal.version)).limit(1);
  if (latest?.status === 'proposed' || (tuning && isSuppressed(tuning, now))) return false;
  const version = (latest?.version ?? 0) + 1;
  await db.insert(schema.routineProposal).values({
    proposalId: adjustmentId, version, subjectRef: base.subjectRef, vehicleRef: base.vehicleRef, dataMode: base.dataMode, proposalType: base.proposalType,
    routineKind: base.routineKind, mode: 'adjust', placeId: base.placeId, baseRoutineRef: base.approvedRoutineRef, baseRoutineVersion: base.approvedRoutineVersion,
    estimatedCondition: suggestion.condition, checkItems: [suggestion.checkItem], explanation: suggestion.explanation, explanationSource: 'template',
    status: 'proposed', includesSynthetic: base.includesSynthetic, createdAt: now,
  }).onConflictDoNothing();
  const unique = [...new Set(suggestion.evidenceIds)];
  if (unique.length) {
    await db.insert(schema.proposalEvidence).values(unique.map((evidenceId) => ({ proposalId: adjustmentId, version, evidenceId, role: 'primary' }))).onConflictDoNothing();
  }
  return true;
}

/** Looks at every routine in force. A routine the user has switched off or deleted is left alone. */
export async function runAdjustmentJudgment(db: Db, subjectRef: string, dataMode: DataMode, now: Date) {
  const rows = await db.select().from(schema.routineProposal).where(and(eq(schema.routineProposal.subjectRef, subjectRef),
    eq(schema.routineProposal.dataMode, dataMode), eq(schema.routineProposal.status, 'approved'), ne(schema.routineProposal.mode, 'adjust'),
    inArray(schema.routineProposal.routineKind, ['commute', 'accumulation']), gt(schema.routineProposal.version, 0)))
    .orderBy(desc(schema.routineProposal.version));
  const seen = new Set<string>();
  const bases = rows.filter((r) => r.approvedRoutineRef && !seen.has(r.proposalId) && seen.add(r.proposalId));
  const tunings = await db.select().from(schema.routineTuning).where(eq(schema.routineTuning.subjectRef, subjectRef));
  const tuningOf = new Map(tunings.map((t) => [t.proposalId, t]));
  let written = 0;
  for (const base of bases) {
    const tuning = tuningOf.get(base.proposalId);
    if (tuning && isSuppressed(tuning, now)) continue;
    const adjustmentId = adjustmentIdFor(subjectRef, base.proposalId);
    const current = await currentApproval(db, base, adjustmentId);
    if (!current) continue;
    const suggestion = current.condition.kind === 'commute' ? await suggestCommute(db, base, current.condition, current.approvedAt, tuning, now)
      : current.condition.kind === 'accumulation' ? await suggestAccumulation(db, base, current.condition, current.approvedAt, tuning, now) : null;
    if (suggestion && await save(db, base, adjustmentId, suggestion, now, tuningOf.get(adjustmentId))) written += 1;
  }
  return { written };
}
