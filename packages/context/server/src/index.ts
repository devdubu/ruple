import { openDatabase } from '@ruple/platform-server';
import * as schema from './db/schema';
export * from './db/schema';
export * from './proposal/proposal-service';
export * from './ingest/evidence-service';
export * from './places/place-service';
export * from './commute/briefing-service';
export { createTmapClient, type Answer, type CarRoute, type PlaceMatch, type Point, type RouteProvider, type TransitRoute, type UnavailableReason } from './external/tmap-client';
export { createStoredRoutes, type StoredAnswer, type StoredRoutes } from './external/stored-routes';
export { createExternalRetentionJob, EXTERNAL_RETENTION_INTERVAL_MS } from './jobs/external-retention-job';
export { createJudgmentJob, judgeSubject, judgmentIntervalMs, judgmentOptions } from './jobs/judgment-job';
export { createDeliveryJob, DELIVERY_INTERVAL_MS } from './jobs/delivery-job';
export { createHttpAutomationClient } from './outbox/http-automation';
export type { GeofenceList } from './ingest/geofences';
export type { IngestRequest, IngestResult } from './ingest/ingest-evidence';
export type { Modification, ResponseRequest, ResponseResult } from './proposal/respond-to-proposal';
export type { ProposalView } from './proposal/read-proposals';
export type { RoutineReactionKind, RoutineReactionRequest, RoutineReactionResult } from './tuning/record-routine-reaction';
export { routineReactions, vehicleMetrics } from './db/values';
export { ContextError, type Clock, type Principal } from './runtime-types';

// Lifecycle and the business schema are owned by this service.
export function createDatabase(connectionString: string, maxConnections?: string) {
  const resource = openDatabase(connectionString, schema, 'ruple_context');
  // The shared database allows a developer 3 connections, fewer than the platform's pool of 5.
  if (maxConnections !== undefined && maxConnections !== '') resource.pool.options.max = connectionLimit(maxConnections);
  return resource;
}

function connectionLimit(value: string) {
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('CONTEXT_DATABASE_MAX_CONNECTIONS must be a positive whole number');
  return limit;
}
