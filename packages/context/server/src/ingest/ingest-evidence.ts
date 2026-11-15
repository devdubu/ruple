// Follows contracts/drafts/context-evidence-ingest (unreviewed draft) and Share/db/rules.md.
import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { vehicleMetrics } from '../db/values';
import { type Clock, ContextError, type DataMode, type Db, type Principal, requestDigest } from '../runtime-types';

/** A place as NaviHelper gives it: unset values are empty strings and 0, not null. */
export interface PlaceItem {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  poiId: string;
  poiSubId: string | null;
  poiProvider: string;
}
export interface BookmarkItem extends PlaceItem {
  category: 'HOME' | 'OFFICE' | 'EV_CHARGING_STATION' | 'DEFAULT';
}

interface IngestCommon {
  eventId: string;
  dataOrigin: 'emulator_live' | 'vehicle_live';
  deviceReceivedAt: string;
}

export interface BookmarkListRequest extends IngestCommon {
  kind: 'bookmark_list';
  firstSinceAppStart: boolean;
  outcome: 'received' | 'unsupported' | 'fetch_failed';
  items?: BookmarkItem[];
  errorDetail?: string;
}

export interface GeofenceTransitionRequest extends IngestCommon {
  kind: 'geofence_transition';
  observedAt?: string;
  geofenceId: string;
  alertId: string;
  transition: 'ENTER' | 'EXIT';
}

export interface RecentDestinationListRequest extends IngestCommon {
  kind: 'recent_destination_list';
  firstSinceAppStart: boolean;
  outcome: 'received' | 'unsupported' | 'fetch_failed';
  items?: PlaceItem[];
  errorDetail?: string;
}

/** RouteStartInfo has no place identifier, so the car reads the destination right after a route starts. */
export interface DestinationIntentRequest extends IngestCommon {
  kind: 'destination_intent';
  event: 'route_started' | 'route_cancelled' | 'destination_read';
  destinationName?: string;
  plannedDurationS?: number;
  plannedDistanceM?: number;
  /** destination_read only. Without guidance the SDK sends empty strings and 0. */
  destination?: PlaceItem;
}

export interface VehicleStateRequest extends IngestCommon {
  kind: 'vehicle_state';
  metric: (typeof vehicleMetrics)[number];
  outcome: 'received' | 'unsupported' | 'fetch_failed';
  valueNumber?: number;
  valueText?: string;
  unit?: string;
  errorDetail?: string;
}

export type IngestRequest = BookmarkListRequest | GeofenceTransitionRequest | RecentDestinationListRequest
  | DestinationIntentRequest | VehicleStateRequest;
type EvidenceStatus = 'present' | 'confirmed_absent' | 'fetch_failed' | 'unsupported';

export interface IngestResult {
  eventId: string;
  evidenceId: string;
  kind: IngestRequest['kind'];
  status: EvidenceStatus;
  result: 'created' | 'unchanged';
  receivedAt: string;
}

// The SDK sends empty strings and 0 instead of null (rules.md "근거 상태 정하기").
export const hasContent = (item: PlaceItem) => item.name !== '' || item.latitude !== 0 || item.longitude !== 0;
const orNull = (value: string | null) => (value === null || value === '' ? null : value);

export function dataModeFor(request: Pick<IngestCommon, 'dataOrigin'>, principal: Principal): DataMode {
  if (request.dataOrigin === 'emulator_live') return 'test';
  // Keep development identities from storing real vehicle data (draft semantic rule, 🚧 under review).
  if (principal.source !== 'verified') throw new ContextError('INVALID_REQUEST', 'vehicle_live needs a verified identity');
  return 'real';
}

function listStatus(request: BookmarkListRequest | RecentDestinationListRequest): EvidenceStatus {
  if (request.outcome === 'unsupported') return 'unsupported';
  if (request.outcome === 'fetch_failed') return 'fetch_failed';
  return (request.items ?? []).some(hasContent) ? 'present' : 'confirmed_absent';
}

/** Stores one evidence event. A resent event (same key, same content) returns its first result. */
export async function ingestEvidence(db: Db, principal: Principal, request: IngestRequest, clock: Clock): Promise<IngestResult> {
  const subjectRef = principal.userId;
  const dataMode = dataModeFor(request, principal);
  const digest = requestDigest(request);

  return db.transaction(async (tx) => {
    // Serialize sends of the same key so a concurrent resend waits and then replays instead of hitting the primary key.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`evidence-ingest:${subjectRef}:${request.eventId}`}, 0))`);
    const [seen] = await tx.select({ event: schema.evidenceIngestEvent, status: schema.evidence.status })
      .from(schema.evidenceIngestEvent)
      .innerJoin(schema.evidence, eq(schema.evidence.id, schema.evidenceIngestEvent.evidenceId))
      .where(and(eq(schema.evidenceIngestEvent.subjectRef, subjectRef), eq(schema.evidenceIngestEvent.eventRef, request.eventId)));
    if (seen) {
      if (seen.event.requestDigest !== digest) throw new ContextError('CONFLICT', 'eventId was already used for different content');
      return {
        eventId: request.eventId, evidenceId: seen.event.evidenceId, kind: request.kind, status: seen.status as EvidenceStatus,
        result: seen.event.result as IngestResult['result'], receivedAt: seen.event.receivedAt.toISOString(),
      };
    }

    const receivedAt = clock.now();
    const stored = await store(tx, principal, dataMode, request, receivedAt);

    await tx.insert(schema.evidenceIngestEvent).values({
      subjectRef, eventRef: request.eventId, requestDigest: digest, evidenceId: stored.evidenceId,
      kind: evidenceKindOf[request.kind], result: stored.result, receivedAt,
    });
    return { eventId: request.eventId, kind: request.kind, receivedAt: receivedAt.toISOString(), ...stored };
  });
}

const evidenceKindOf = {
  bookmark_list: 'bookmark_list', geofence_transition: 'visit', recent_destination_list: 'recent_destination_list',
  destination_intent: 'current_destination', vehicle_state: 'vehicle_state',
} as const;

function store(tx: Db, principal: Principal, dataMode: DataMode, request: IngestRequest, receivedAt: Date) {
  switch (request.kind) {
    case 'bookmark_list':
    case 'recent_destination_list': return storePlaceList(tx, principal, dataMode, request, receivedAt);
    case 'geofence_transition': return storeGeofenceTransition(tx, principal, dataMode, request, receivedAt);
    case 'destination_intent': return storeDestinationIntent(tx, principal, dataMode, request, receivedAt);
    case 'vehicle_state': return storeVehicleState(tx, principal, dataMode, request, receivedAt);
  }
}

function evidenceBase(principal: Principal, dataMode: DataMode, request: IngestRequest, receivedAt: Date) {
  return {
    subjectRef: principal.userId, vehicleRef: principal.vehicleId ?? null, deviceRef: principal.deviceId ?? null,
    dataMode, dataOrigin: request.dataOrigin, usageScope: 'allowed', receivedAt,
    deviceReceivedAt: new Date(request.deviceReceivedAt),
  };
}

/**
 * When the car last saw this value. The collector keeps what it could not send and sends it later, so the time the
 * server received it can be hours after the car saw it: an old "parked" must not look confirmed just now.
 * A device clock ahead of the server is not trusted.
 */
function confirmedAtOf(request: IngestRequest, receivedAt: Date) {
  const device = new Date(request.deviceReceivedAt);
  return device.getTime() < receivedAt.getTime() ? device : receivedAt;
}

/** A late or repeated delivery never moves the confirmation back. */
const laterOf = (previous: Date | null, next: Date) => (previous && previous.getTime() > next.getTime() ? previous : next);

/** Place category implied by the bookmark slot. DEFAULT bookmarks say nothing about the kind of place. */
function bookmarkCategory(category: BookmarkItem['category']) {
  const byBookmark = { HOME: 'home', OFFICE: 'office', EV_CHARGING_STATION: 'fuel_charge' } as const;
  const placeCategory = category === 'DEFAULT' ? undefined : byBookmark[category];
  return placeCategory ? { category: placeCategory, categorySource: 'rule' } : { category: null, categorySource: null };
}

/** Finds the place with the same POI identifier, or creates it (rules.md "장소 묶기" step 1). */
async function placeFor(tx: Db, principal: Principal, dataMode: DataMode, origin: string, item: PlaceItem, at: Date,
  placeSource: 'registered' | 'intended', category: BookmarkItem['category'] | null) {
  const poiId = orNull(item.poiId);
  // Places without a POI identifier wait for the coordinate rule (🚧 distance not decided).
  if (!poiId || !hasContent(item)) return null;
  const provider = orNull(item.poiProvider);
  const subId = orNull(item.poiSubId);
  const sameIdentifier = and(
    eq(schema.place.subjectRef, principal.userId), eq(schema.place.dataMode, dataMode), eq(schema.place.poiId, poiId),
    sql`coalesce(${schema.place.poiProvider}, '') = ${provider ?? ''}`,
    sql`coalesce(${schema.place.poiSubId}, '') = ${subId ?? ''}`,
  );
  // Insert first and let place_poi_unique drop a duplicate, so two lists with the same new place cannot both create it.
  await tx.insert(schema.place).values({
    id: randomUUID(), subjectRef: principal.userId, dataMode, dataOrigin: origin, usageScope: 'allowed',
    name: orNull(item.name), address: orNull(item.address), latitude: item.latitude, longitude: item.longitude,
    poiId, poiSubId: subId, poiProvider: provider, placeSource,
    ...(category ? bookmarkCategory(category) : { category: null, categorySource: null }), sensitive: false, createdAt: at,
  }).onConflictDoNothing();
  const [place] = await tx.select({ id: schema.place.id }).from(schema.place).where(sameIdentifier);
  return place.id;
}

async function storePlaceList(tx: Db, principal: Principal, dataMode: DataMode,
  request: BookmarkListRequest | RecentDestinationListRequest, receivedAt: Date) {
  const status = listStatus(request);
  const bookmarks = request.kind === 'bookmark_list';
  const items = [];
  for (const [position, item] of (request.items ?? []).entries()) {
    const category = bookmarks ? (item as BookmarkItem).category : null;
    items.push({ position, category, hasContent: hasContent(item),
      placeId: await placeFor(tx, principal, dataMode, request.dataOrigin, item, receivedAt, bookmarks ? 'registered' : 'intended', category) });
  }

  // Same list as the previous one: keep the old row and only move its last confirmed time (rules.md "같은 값이 다시 올 때").
  // Only values compare; each failure is kept as its own row so its error detail is not lost.
  const [previous] = await tx.select().from(schema.evidence)
    .where(and(eq(schema.evidence.subjectRef, principal.userId), eq(schema.evidence.dataMode, dataMode),
      eq(schema.evidence.kind, request.kind)))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  const comparable = status === 'present' || status === 'confirmed_absent';
  if (previous && comparable && !request.firstSinceAppStart && previous.status === status) {
    const previousItems = await tx.select().from(schema.placeListItem)
      .where(eq(schema.placeListItem.evidenceId, previous.id)).orderBy(schema.placeListItem.position);
    const same = JSON.stringify(previousItems.map(({ position, category, hasContent: c, placeId }) =>
      ({ position, category, hasContent: c, placeId }))) === JSON.stringify(items);
    if (same) {
      await tx.update(schema.evidence).set({ lastConfirmedAt: laterOf(previous.lastConfirmedAt, confirmedAtOf(request, receivedAt)) })
        .where(eq(schema.evidence.id, previous.id));
      return { evidenceId: previous.id, status, result: 'unchanged' as const };
    }
  }

  const evidenceId = randomUUID();
  await tx.insert(schema.evidence).values({
    ...evidenceBase(principal, dataMode, request, receivedAt), id: evidenceId, kind: request.kind, source: 'navihelper',
    basis: bookmarks ? 'registered' : 'intended', status, errorDetail: request.errorDetail ?? null,
    lastConfirmedAt: confirmedAtOf(request, receivedAt),
  });
  if (items.length) await tx.insert(schema.placeListItem).values(items.map((item) => ({ evidenceId, ...item })));
  return { evidenceId, status, result: 'created' as const };
}

async function storeGeofenceTransition(
  tx: Db, principal: Principal, dataMode: DataMode, request: GeofenceTransitionRequest, receivedAt: Date,
) {
  // Removed geofences still accept late alerts; only other users' (or other mode's) geofences are hidden.
  const [geofence] = await tx.select().from(schema.geofence).where(and(eq(schema.geofence.id, request.geofenceId),
    eq(schema.geofence.subjectRef, principal.userId), eq(schema.geofence.dataMode, dataMode)));
  if (!geofence) throw new ContextError('NOT_FOUND', 'geofence not found');

  const evidenceId = randomUUID();
  await tx.insert(schema.evidence).values({
    ...evidenceBase(principal, dataMode, request, receivedAt), id: evidenceId, kind: 'visit', source: 'fused_location',
    basis: 'observed', status: 'present', placeId: geofence.placeId,
    observedAt: request.observedAt ? new Date(request.observedAt) : null, sourceVersion: null,
  });
  await tx.insert(schema.visitObservation).values({
    evidenceId, visitKind: request.transition === 'ENTER' ? 'geofence_enter' : 'geofence_exit',
    placeLink: 'direct', geofenceId: geofence.id,
  });
  return { evidenceId, status: 'present' as const, result: 'created' as const };
}

async function storeDestinationIntent(tx: Db, principal: Principal, dataMode: DataMode, request: DestinationIntentRequest, receivedAt: Date) {
  const read = request.event === 'destination_read';
  const destination = read && request.destination && hasContent(request.destination) ? request.destination : null;
  const placeId = destination
    ? await placeFor(tx, principal, dataMode, request.dataOrigin, destination, receivedAt, 'intended', null) : null;
  const destinationName = read ? (destination ? orNull(destination.name) : null) : orNull(request.destinationName ?? null);
  // An empty read after a cancellation is kept: it tells which read follows which start.
  const hasDestination = request.event !== 'route_cancelled' && destinationName !== null;
  const evidenceId = randomUUID();
  await tx.insert(schema.evidence).values({
    ...evidenceBase(principal, dataMode, request, receivedAt), id: evidenceId, kind: 'current_destination', source: 'navihelper',
    basis: 'intended', status: read && !hasDestination ? 'confirmed_absent' : 'present', placeId,
  });
  await tx.insert(schema.destinationObservation).values({
    evidenceId, intentEvent: request.event, destinationName, hasDestination,
    plannedDurationS: request.plannedDurationS ?? null, plannedDistanceM: request.plannedDistanceM ?? null,
  });
  return { evidenceId, status: read && !hasDestination ? 'confirmed_absent' as const : 'present' as const, result: 'created' as const };
}

async function storeVehicleState(tx: Db, principal: Principal, dataMode: DataMode, request: VehicleStateRequest, receivedAt: Date) {
  const status: EvidenceStatus = request.outcome === 'received' ? 'present' : request.outcome;
  const valueNumber = request.valueNumber ?? null;
  const valueText = request.valueText ?? null;
  if (status === 'present' && (valueNumber === null) === (valueText === null)) {
    throw new ContextError('INVALID_REQUEST', 'a received vehicle value needs exactly one value');
  }
  // The odometer repeats about every 4 seconds; a new row appears only when the value or its state changes.
  const [previous] = await tx.select({ evidence: schema.evidence, reading: schema.vehicleStateReading }).from(schema.evidence)
    .innerJoin(schema.vehicleStateReading, eq(schema.vehicleStateReading.evidenceId, schema.evidence.id))
    .where(and(eq(schema.evidence.subjectRef, principal.userId), eq(schema.evidence.dataMode, dataMode),
      eq(schema.evidence.kind, 'vehicle_state'), eq(schema.vehicleStateReading.metric, request.metric)))
    .orderBy(desc(schema.evidence.receivedAt)).limit(1);
  if (previous && status !== 'fetch_failed' && previous.evidence.status === status
    && previous.reading.valueNumber === valueNumber && previous.reading.valueText === valueText) {
    await tx.update(schema.evidence)
      .set({ lastConfirmedAt: laterOf(previous.evidence.lastConfirmedAt, confirmedAtOf(request, receivedAt)) })
      .where(eq(schema.evidence.id, previous.evidence.id));
    return { evidenceId: previous.evidence.id, status, result: 'unchanged' as const };
  }
  const evidenceId = randomUUID();
  await tx.insert(schema.evidence).values({
    ...evidenceBase(principal, dataMode, request, receivedAt), id: evidenceId, kind: 'vehicle_state', source: 'vehicle', basis: 'observed',
    status, errorDetail: request.errorDetail ?? null, lastConfirmedAt: confirmedAtOf(request, receivedAt),
  });
  await tx.insert(schema.vehicleStateReading).values({ evidenceId, metric: request.metric, valueNumber, valueText, unit: request.unit ?? null });
  return { evidenceId, status, result: 'created' as const };
}
