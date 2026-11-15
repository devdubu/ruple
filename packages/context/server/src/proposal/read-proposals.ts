// Follows contracts/drafts/context-routine-proposal 0.2.0 (unreviewed draft).
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { commuteRule } from '../commute/judge-commute';
import { ContextError, type Db } from '../runtime-types';
import { byPriority } from './frequency-cap';
import type { AccumulationCondition, AdjustmentNote, CommuteCondition, MaintenanceCondition } from './conditions';

type ProposalStatus = 'proposed' | 'approved' | 'rejected' | 'superseded' | 'withdrawn';
type Category = 'HOME' | 'OFFICE' | 'EV_CHARGING_STATION' | 'DEFAULT';
type EvidenceCount = { primary: number; supporting: number };

interface ViewCommon {
  proposalId: string;
  version: number;
  status: ProposalStatus;
  place: { placeId: string; name: string | null; registeredCategory: Category | null; category: string | null };
  explanation: { text: string; source: 'template' | 'ai' };
  includesSynthetic: boolean;
  dataMode: 'test' | 'real';
  createdAt: string;
}

export interface CommuteView extends ViewCommon {
  routineKind: 'commute';
  mode: 'timed' | 'confirm' | 'adjust';
  adjustment?: AdjustmentNote;
  /** `leaving` only on a confirm card: approving it as it is starts the routine when the user leaves home. */
  condition: { weekdays: number[]; departureLocalTime: string | null; timeZone: 'Asia/Seoul';
    leaving?: { placeId: string; between: [string, string] } };
  checkItems: ('departure_time' | 'weekdays')[];
  basis: { registered: boolean; observedDays: number; matchedDays: number; windowStart: string; windowEnd: string;
    confidence: 'frequent' | 'sometimes' | null; evidenceCount: EvidenceCount };
}

export interface AccumulationView extends ViewCommon {
  routineKind: 'accumulation';
  mode: 'ask' | 'propose' | 'adjust';
  adjustment?: AdjustmentNote;
  condition: { intervalDays: number | null; thresholdSource: 'history' | null; lastVisitAt: string;
    nextDueAt: string | null; choicesDays: number[] | null; timeZone: 'Asia/Seoul' };
  checkItems: 'interval_days'[];
  basis: { registered: boolean; visitCount: number; intervalsDays: number[]; windowStart: string; windowEnd: string;
    evidenceCount: EvidenceCount };
}

export interface MaintenanceView extends ViewCommon {
  routineKind: 'maintenance';
  mode: 'propose';
  condition: { item: 'engine_oil'; baselineAt: string; baselineOdometerKm: number | null; kmSinceBaseline: number | null;
    thresholdKm: number; thresholdMonths: number; thresholdSource: 'official'; source: string; nextDueAt: string;
    dueBy: 'months' | 'km'; timeZone: 'Asia/Seoul' };
  checkItems: 'threshold'[];
  basis: { answeredItem: 'engine_oil'; windowStart: string; windowEnd: string; evidenceCount: EvidenceCount };
}

export type ProposalView = CommuteView | AccumulationView | MaintenanceView;

interface PatternUncertainty { observedDays: number; matchedDays: number }
type ProposalRow = typeof schema.routineProposal.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Latest version of each of the subject's proposals. */
async function latestRows(db: Db, subjectRef: string, proposalId?: string): Promise<ProposalRow[]> {
  const rows = await db.select().from(schema.routineProposal)
    .where(and(eq(schema.routineProposal.subjectRef, subjectRef),
      proposalId ? eq(schema.routineProposal.proposalId, proposalId) : undefined))
    .orderBy(desc(schema.routineProposal.version));
  const latest = new Map<string, ProposalRow>();
  for (const row of rows) if (!latest.has(row.proposalId)) latest.set(row.proposalId, row);
  return [...latest.values()];
}

async function toView(db: Db, row: ProposalRow): Promise<ProposalView> {
  const links = await db.select({ role: schema.proposalEvidence.role, kind: schema.evidence.kind, evidenceId: schema.evidence.id })
    .from(schema.proposalEvidence)
    .innerJoin(schema.evidence, eq(schema.evidence.id, schema.proposalEvidence.evidenceId))
    .where(and(eq(schema.proposalEvidence.proposalId, row.proposalId), eq(schema.proposalEvidence.version, row.version)));
  const registrationIds = links.filter((l) => l.kind === 'bookmark_list').map((l) => l.evidenceId);
  const evidenceCount = {
    primary: links.filter((l) => l.role === 'primary').length,
    supporting: links.filter((l) => l.role === 'supporting').length,
  };

  const placeId = row.placeId as string;
  const [place] = await db.select({ name: schema.place.name, category: schema.place.category })
    .from(schema.place).where(eq(schema.place.id, placeId));
  const [listed] = registrationIds.length
    ? await db.select({ category: schema.placeListItem.category }).from(schema.placeListItem)
      .where(and(inArray(schema.placeListItem.evidenceId, registrationIds), eq(schema.placeListItem.placeId, placeId)))
    : [];
  const [pattern] = row.patternId
    ? await db.select().from(schema.personalPattern).where(eq(schema.personalPattern.id, row.patternId))
    : [];

  const common: ViewCommon = {
    proposalId: row.proposalId,
    version: row.version,
    status: row.status as ProposalStatus,
    place: { placeId, name: place?.name ?? null, registeredCategory: (listed?.category as Category | undefined) ?? null,
      category: place?.category ?? null },
    explanation: { text: row.explanation ?? '', source: (row.explanationSource as 'template' | 'ai' | null) ?? 'template' },
    includesSynthetic: row.includesSynthetic,
    dataMode: row.dataMode as ProposalView['dataMode'],
    createdAt: row.createdAt.toISOString(),
  };
  const windowEnd = (pattern?.windowEnd ?? row.createdAt).toISOString();

  if (row.routineKind === 'accumulation') {
    const c = row.estimatedCondition as AccumulationCondition;
    return {
      ...common, routineKind: 'accumulation', mode: row.mode as AccumulationView['mode'], ...(c.adjustment ? { adjustment: c.adjustment } : {}),
      condition: { intervalDays: c.intervalDays, thresholdSource: c.thresholdSource === 'history' ? 'history' : null,
        lastVisitAt: c.lastVisitAt, nextDueAt: c.nextDueAt, choicesDays: c.choicesDays, timeZone: c.timeZone },
      checkItems: row.checkItems as AccumulationView['checkItems'],
      basis: { registered: registrationIds.length > 0, visitCount: c.visitCount, intervalsDays: c.intervalsDays,
        windowStart: (pattern?.windowStart ?? new Date(c.lastVisitAt)).toISOString(), windowEnd, evidenceCount },
    };
  }
  if (row.routineKind === 'maintenance') {
    const c = row.estimatedCondition as MaintenanceCondition;
    return {
      ...common, routineKind: 'maintenance', mode: 'propose',
      condition: { item: c.item, baselineAt: c.baselineAt, baselineOdometerKm: c.baselineOdometerKm,
        kmSinceBaseline: c.kmSinceBaseline === null ? null : Math.round(c.kmSinceBaseline * 10) / 10, thresholdKm: c.thresholdKm, thresholdMonths: c.thresholdMonths,
        thresholdSource: c.thresholdSource, source: c.source, nextDueAt: c.nextDueAt,
        dueBy: c.nextDueAt === c.dueByTimeAt ? 'months' : 'km', timeZone: c.timeZone },
      checkItems: row.checkItems as MaintenanceView['checkItems'],
      basis: { answeredItem: c.item, windowStart: c.baselineAt, windowEnd: row.createdAt.toISOString(), evidenceCount },
    };
  }

  const c = row.estimatedCondition as CommuteCondition;
  const uncertainty = pattern?.uncertainty as PatternUncertainty | undefined;
  // Without a pattern (registration only) the window is the judgment window ending at creation.
  const windowStart = pattern?.windowStart ?? new Date(row.createdAt.getTime() - commuteRule.windowDays * DAY_MS);
  return {
    ...common, routineKind: 'commute', mode: row.mode as CommuteView['mode'], ...(c.adjustment ? { adjustment: c.adjustment } : {}),
    condition: { weekdays: c.weekdays, departureLocalTime: c.departure, timeZone: c.timeZone,
      ...(c.departure === null && c.leaving ? { leaving: c.leaving } : {}) },
    checkItems: row.checkItems as CommuteView['checkItems'],
    basis: {
      registered: registrationIds.length > 0,
      observedDays: uncertainty?.observedDays ?? 0,
      matchedDays: uncertainty?.matchedDays ?? 0,
      windowStart: windowStart.toISOString(),
      windowEnd,
      confidence: (row.confidenceLevel as CommuteView['basis']['confidence'] | null) ?? null,
      evidenceCount,
    },
  };
}

/**
 * Lists the subject's proposals (latest version each), by default only those still waiting for an answer.
 * A proposal whose approval is being registered (pending, unknown) stays `proposed` but cannot be answered again,
 * so it is left out of the `proposed` list, unless that request got no answer after every retry. With `now`, proposals hidden by "not this time" (M7) are left out too.
 */
export async function listProposals(db: Db, subjectRef: string, status: ProposalStatus = 'proposed', now?: Date) {
  const inFlight = await db.select({ proposalId: schema.proposalResponse.proposalId, version: schema.proposalResponse.version,
    eventStatus: schema.outboxEvent.status })
    .from(schema.proposalResponse)
    // approval_request_ref is text; compare the event's uuid as text.
      .leftJoin(schema.outboxEvent, eq(sql`${schema.outboxEvent.id}::text`, schema.proposalResponse.approvalRequestRef))
    .where(and(eq(schema.proposalResponse.subjectRef, subjectRef),
      inArray(schema.proposalResponse.approvalState, ['pending', 'unknown'])));
  // A request that got no answer after every retry no longer blocks the card: the user may approve again (R1).
  const busy = new Set(inFlight.filter((r) => r.eventStatus !== 'dead').map((r) => `${r.proposalId}:${r.version}`));
  const waiting = status === 'proposed';
  const rows = (await latestRows(db, subjectRef))
    .filter((r) => r.status === status)
    .filter((r) => !(waiting && busy.has(`${r.proposalId}:${r.version}`)))
    .filter((r) => !(waiting && now && r.hiddenUntil && r.hiddenUntil > now))
    .sort(byPriority);
  return { proposals: await Promise.all(rows.map((row) => toView(db, row))) };
}

/** One proposal of the subject. Another user's proposal looks the same as a missing one. */
export async function getProposal(db: Db, subjectRef: string, proposalId: string): Promise<ProposalView> {
  const [row] = await latestRows(db, subjectRef, proposalId);
  if (!row) throw new ContextError('NOT_FOUND', 'proposal not found');
  return toView(db, row);
}
