// Follows contracts/drafts/context-routine-proposal (unreviewed draft).
import { and, desc, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { commuteRule } from '../commute/judge-commute';
import { ContextError, type Db } from '../runtime-types';

type ProposalStatus = 'proposed' | 'approved' | 'rejected' | 'superseded' | 'withdrawn';
type Category = 'HOME' | 'OFFICE' | 'EV_CHARGING_STATION' | 'DEFAULT';

export interface ProposalView {
  proposalId: string;
  version: number;
  routineKind: 'commute';
  mode: 'timed' | 'confirm';
  status: ProposalStatus;
  place: { placeId: string; name: string | null; registeredCategory: Category | null };
  condition: { weekdays: number[]; departureLocalTime: string | null; timeZone: 'Asia/Seoul' };
  checkItems: ('departure_time' | 'weekdays')[];
  basis: {
    registered: boolean;
    observedDays: number;
    matchedDays: number;
    windowStart: string;
    windowEnd: string;
    confidence: 'frequent' | 'sometimes' | null;
    evidenceCount: { primary: number; supporting: number };
  };
  explanation: { text: string; source: 'template' | 'ai' };
  includesSynthetic: boolean;
  dataMode: 'test' | 'real';
  createdAt: string;
}

interface CommuteCondition { kind: 'commute'; weekdays: number[]; departure: string | null; timeZone: 'Asia/Seoul' }
interface PatternUncertainty { observedDays: number; matchedDays: number; confidence: 'frequent' | 'sometimes' | null }
type ProposalRow = typeof schema.routineProposal.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Latest version of each of the subject's proposals. */
async function latestRows(db: Db, subjectRef: string, proposalId?: string): Promise<ProposalRow[]> {
  const rows = await db.select().from(schema.routineProposal)
    // 🚧 The query contract draft covers commute only; accumulation and maintenance join it in step 6.
    .where(and(eq(schema.routineProposal.subjectRef, subjectRef), eq(schema.routineProposal.routineKind, 'commute'),
      proposalId ? eq(schema.routineProposal.proposalId, proposalId) : undefined))
    .orderBy(desc(schema.routineProposal.version));
  const latest = new Map<string, ProposalRow>();
  for (const row of rows) if (!latest.has(row.proposalId)) latest.set(row.proposalId, row);
  return [...latest.values()];
}

async function toView(db: Db, row: ProposalRow): Promise<ProposalView> {
  const condition = row.estimatedCondition as CommuteCondition;
  const links = await db.select({ role: schema.proposalEvidence.role, kind: schema.evidence.kind, evidenceId: schema.evidence.id })
    .from(schema.proposalEvidence)
    .innerJoin(schema.evidence, eq(schema.evidence.id, schema.proposalEvidence.evidenceId))
    .where(and(eq(schema.proposalEvidence.proposalId, row.proposalId), eq(schema.proposalEvidence.version, row.version)));
  const registrationIds = links.filter((l) => l.kind === 'bookmark_list').map((l) => l.evidenceId);

  const placeId = row.placeId as string;
  const [place] = await db.select({ name: schema.place.name }).from(schema.place).where(eq(schema.place.id, placeId));
  const [listed] = registrationIds.length
    ? await db.select({ category: schema.placeListItem.category }).from(schema.placeListItem)
      .where(and(inArray(schema.placeListItem.evidenceId, registrationIds), eq(schema.placeListItem.placeId, placeId)))
    : [];

  const [pattern] = row.patternId
    ? await db.select().from(schema.personalPattern).where(eq(schema.personalPattern.id, row.patternId))
    : [];
  const uncertainty = pattern?.uncertainty as PatternUncertainty | undefined;
  // Without a pattern (registration only) the window is the judgment window ending at creation.
  const windowEnd = pattern?.windowEnd ?? row.createdAt;
  const windowStart = pattern?.windowStart ?? new Date(row.createdAt.getTime() - commuteRule.windowDays * DAY_MS);

  return {
    proposalId: row.proposalId,
    version: row.version,
    routineKind: 'commute',
    mode: row.mode as ProposalView['mode'],
    status: row.status as ProposalStatus,
    place: { placeId, name: place?.name ?? null, registeredCategory: (listed?.category as Category | undefined) ?? null },
    condition: { weekdays: condition.weekdays, departureLocalTime: condition.departure, timeZone: condition.timeZone },
    checkItems: row.checkItems as ProposalView['checkItems'],
    basis: {
      registered: registrationIds.length > 0,
      observedDays: uncertainty?.observedDays ?? 0,
      matchedDays: uncertainty?.matchedDays ?? 0,
      windowStart: windowStart.toISOString(),
      windowEnd: windowEnd.toISOString(),
      confidence: (row.confidenceLevel as ProposalView['basis']['confidence'] | null) ?? null,
      evidenceCount: {
        primary: links.filter((l) => l.role === 'primary').length,
        supporting: links.filter((l) => l.role === 'supporting').length,
      },
    },
    explanation: { text: row.explanation ?? '', source: (row.explanationSource as 'template' | 'ai' | null) ?? 'template' },
    includesSynthetic: row.includesSynthetic,
    dataMode: row.dataMode as ProposalView['dataMode'],
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Lists the subject's proposals (latest version each), by default only those still waiting for an answer.
 * A proposal whose approval is being registered (pending, unknown) stays `proposed` but cannot be answered again,
 * so it is left out of the `proposed` list.
 */
export async function listProposals(db: Db, subjectRef: string, status: ProposalStatus = 'proposed') {
  const inFlight = await db.select({ proposalId: schema.proposalResponse.proposalId, version: schema.proposalResponse.version })
    .from(schema.proposalResponse)
    .where(and(eq(schema.proposalResponse.subjectRef, subjectRef),
      inArray(schema.proposalResponse.approvalState, ['pending', 'unknown'])));
  const busy = new Set(inFlight.map((r) => `${r.proposalId}:${r.version}`));
  const rows = (await latestRows(db, subjectRef))
    .filter((r) => r.status === status && !(status === 'proposed' && busy.has(`${r.proposalId}:${r.version}`)))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return { proposals: await Promise.all(rows.map((row) => toView(db, row))) };
}

/** One proposal of the subject. Another user's proposal looks the same as a missing one. */
export async function getProposal(db: Db, subjectRef: string, proposalId: string): Promise<ProposalView> {
  const [row] = await latestRows(db, subjectRef, proposalId);
  if (!row) throw new ContextError('NOT_FOUND', 'proposal not found');
  return toView(db, row);
}
