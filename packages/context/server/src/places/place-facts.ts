// Read-only answers about a user's places. Follows the unreviewed drafts
// contracts/drafts/context-evidence-context and contracts/drafts/context-place-options.
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import { ContextError, type DataMode, type Db, type Principal } from '../runtime-types';

/** A list not received or confirmed again for this long is stale (draft decision E2, not reviewed). */
const STALE_AFTER_MS = 14 * 86_400_000;
const SLOT_ORDER = ['HOME', 'OFFICE', 'EV_CHARGING_STATION', 'DEFAULT'];
const LIST_KINDS = ['bookmark_list', 'recent_destination_list'] as const;
const VALUE_STATUSES = ['present', 'confirmed_absent'];

type ListKind = (typeof LIST_KINDS)[number];
type EvidenceRow = typeof schema.evidence.$inferSelect;
export type FactStatus = 'present' | 'confirmed_absent' | 'fetch_failed' | 'stale' | 'unsupported';

const iso = (value: Date | null | undefined) => value?.toISOString() ?? null;

interface FactBase {
  status: FactStatus;
  observedAt: string | null;
  receivedAt: string | null;
  lastConfirmedAt: string | null;
  evidenceRefs: string[];
}

export interface EvidenceContext {
  asOf: string;
  dataMode: DataMode;
  placeId: string;
  facts: {
    registration: FactBase & {
      basis: 'registered'; source: 'navihelper';
      value: { registered: boolean; registeredCategory: string | null } | null;
    };
    lastVisit: FactBase & {
      basis: 'observed'; source: 'fused_location';
      value: { visitId: string; arrivedAt: string; departedAt: string | null; strength: string } | null;
    };
  };
}

export interface PlaceOption {
  placeId: string;
  origin: 'bookmark' | 'recent_destination';
  registeredCategory: string | null;
  name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  poiId: string | null;
  poiSubId: string | null;
  poiProvider: string | null;
}

export interface PlaceOptions {
  asOf: string;
  dataMode: DataMode;
  sources: Record<'bookmarks' | 'recentDestinations', { status: FactStatus; receivedAt: string | null }>;
  options: PlaceOption[];
}

const usableEvidence = (subjectRef: string) => and(eq(schema.evidence.subjectRef, subjectRef),
  eq(schema.evidence.usageScope, 'allowed'), isNull(schema.evidence.usageStoppedAt));

/** The state of a list: the latest report decides the status, the latest list that held values answers with them. */
async function listState(db: Db, subjectRef: string, dataMode: string, kind: ListKind, now: Date) {
  const lists = and(usableEvidence(subjectRef), eq(schema.evidence.dataMode, dataMode), eq(schema.evidence.kind, kind));
  const [latest] = await db.select().from(schema.evidence).where(lists).orderBy(desc(schema.evidence.receivedAt)).limit(1);
  const [received] = await db.select().from(schema.evidence).where(and(lists, inArray(schema.evidence.status, VALUE_STATUSES)))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  return { status: currentStatus(latest, now), received: received as EvidenceRow | undefined };
}

export function currentStatus(latest: EvidenceRow | undefined, now: Date): FactStatus {
  if (!latest) return 'fetch_failed';
  if (!VALUE_STATUSES.includes(latest.status)) return latest.status as FactStatus;
  const confirmedAt = (latest.lastConfirmedAt ?? latest.receivedAt).getTime();
  return now.getTime() - confirmedAt > STALE_AFTER_MS ? 'stale' : latest.status as FactStatus;
}

async function registrationFact(db: Db, place: typeof schema.place.$inferSelect, now: Date) {
  const { status, received } = await listState(db, place.subjectRef, place.dataMode, 'bookmark_list', now);
  const base = {
    basis: 'registered' as const, source: 'navihelper' as const, observedAt: iso(received?.observedAt),
    receivedAt: iso(received?.receivedAt), lastConfirmedAt: iso(received?.lastConfirmedAt), evidenceRefs: received ? [received.id] : [],
  };
  if (!received) return { ...base, status, value: null };
  const [item] = await db.select({ category: schema.placeListItem.category }).from(schema.placeListItem)
    .where(and(eq(schema.placeListItem.evidenceId, received.id), eq(schema.placeListItem.placeId, place.id))).limit(1);
  // Only a current list can say whether the place is on it; stale and failed keep their own status.
  const listed: FactStatus = item ? 'present' : 'confirmed_absent';
  return {
    ...base, status: VALUE_STATUSES.includes(status) ? listed : status,
    value: { registered: item !== undefined, registeredCategory: item?.category ?? null },
  };
}

async function lastVisitFact(db: Db, place: typeof schema.place.$inferSelect) {
  const base = { basis: 'observed' as const, source: 'fused_location' as const, lastConfirmedAt: null };
  const [visit] = await db.select().from(schema.placeVisit)
    .where(and(eq(schema.placeVisit.subjectRef, place.subjectRef), eq(schema.placeVisit.dataMode, place.dataMode),
      eq(schema.placeVisit.placeId, place.id)))
    .orderBy(desc(schema.placeVisit.arrivedAt)).limit(1);
  if (!visit) return { ...base, status: 'confirmed_absent' as const, observedAt: null, receivedAt: null, evidenceRefs: [], value: null };
  const links = await db.select({ id: schema.evidence.id, observedAt: schema.evidence.observedAt, receivedAt: schema.evidence.receivedAt })
    .from(schema.placeVisitEvidence)
    .innerJoin(schema.evidence, eq(schema.evidence.id, schema.placeVisitEvidence.evidenceId))
    .where(and(eq(schema.placeVisitEvidence.visitId, visit.id), eq(schema.evidence.kind, 'visit')))
    .orderBy(asc(schema.evidence.receivedAt));
  return {
    ...base, status: 'present' as const, observedAt: iso(links[0]?.observedAt ?? visit.arrivedAt),
    receivedAt: iso(links[0]?.receivedAt ?? visit.createdAt), evidenceRefs: links.map((l) => l.id),
    value: { visitId: visit.id, arrivedAt: visit.arrivedAt.toISOString(), departedAt: iso(visit.departedAt), strength: visit.strength },
  };
}

/** Other users' places, places no longer in use and sensitive places all answer as missing. */
export async function readEvidenceContext(db: Db, subjectRef: string, placeId: string, now: Date): Promise<EvidenceContext> {
  const [place] = await db.select().from(schema.place).where(and(eq(schema.place.id, placeId),
    eq(schema.place.subjectRef, subjectRef), isNull(schema.place.usageStoppedAt), eq(schema.place.sensitive, false)));
  if (!place) throw new ContextError('NOT_FOUND', 'place not found');
  return {
    asOf: now.toISOString(), dataMode: place.dataMode as DataMode, placeId: place.id,
    facts: { registration: await registrationFact(db, place, now), lastVisit: await lastVisitFact(db, place) },
  };
}

async function listItems(db: Db, list: EvidenceRow | undefined) {
  if (!list) return [];
  return db.select().from(schema.placeListItem)
    .where(eq(schema.placeListItem.evidenceId, list.id)).orderBy(asc(schema.placeListItem.position));
}

/** Bookmarks first by slot, then recent destinations in list order. A place on both counts as a bookmark. */
export async function readPlaceOptions(db: Db, principal: Principal, now: Date): Promise<PlaceOptions> {
  const subjectRef = principal.userId;
  const [latest] = await db.select({ dataMode: schema.evidence.dataMode }).from(schema.evidence)
    .where(and(usableEvidence(subjectRef), inArray(schema.evidence.kind, [...LIST_KINDS])))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  const dataMode = (latest?.dataMode ?? (principal.source === 'development' ? 'test' : 'real')) as DataMode;

  const bookmarks = await listState(db, subjectRef, dataMode, 'bookmark_list', now);
  const recent = await listState(db, subjectRef, dataMode, 'recent_destination_list', now);
  const slot = (category: string | null) => SLOT_ORDER.indexOf(category ?? '');
  const candidates = [
    ...(await listItems(db, bookmarks.received)).sort((a, b) => slot(a.category) - slot(b.category))
      .map((item) => ({ ...item, origin: 'bookmark' as const })),
    ...(await listItems(db, recent.received)).map((item) => ({ ...item, category: null, origin: 'recent_destination' as const })),
  ].filter((item) => item.hasContent && item.placeId);

  const ids = [...new Set(candidates.map((item) => item.placeId as string))];
  const places = ids.length ? await db.select().from(schema.place).where(and(inArray(schema.place.id, ids),
    eq(schema.place.subjectRef, subjectRef), isNull(schema.place.usageStoppedAt), eq(schema.place.sensitive, false))) : [];
  const byId = new Map(places.map((place) => [place.id, place]));

  const seen = new Set<string>();
  const options = candidates.flatMap((item): PlaceOption[] => {
    const place = byId.get(item.placeId as string);
    if (!place || seen.has(place.id)) return [];
    seen.add(place.id);
    return [{
      placeId: place.id, origin: item.origin, registeredCategory: item.category, name: place.name, address: place.address,
      latitude: place.latitude, longitude: place.longitude, poiId: place.poiId, poiSubId: place.poiSubId, poiProvider: place.poiProvider,
    }];
  });
  const source = (state: typeof bookmarks) => ({ status: state.status, receivedAt: iso(state.received?.receivedAt) });
  return { asOf: now.toISOString(), dataMode, sources: { bookmarks: source(bookmarks), recentDestinations: source(recent) }, options };
}
