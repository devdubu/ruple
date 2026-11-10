import { createHash } from 'node:crypto';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type * as schema from './db/schema';

/** A database or an open transaction; the functions below work in either. */
export type Db = PgDatabase<NodePgQueryResultHKT, typeof schema, ExtractTablesWithRelations<typeof schema>>;
export type DataMode = 'test' | 'real';

/** Same shape as `@ruple/platform` RuntimeContext.principal (server-verified identity). */
export interface Principal {
  userId: string;
  deviceId?: string;
  vehicleId?: string;
  source: 'development' | 'verified';
}

/** Same shape as `@ruple/platform` Clock. Business time always comes from here. */
export interface Clock { now(): Date }

/** Business error mapped to a platform-http@1.0.0 error code by the HTTP layer. */
export class ContextError extends Error {
  constructor(readonly code: 'INVALID_REQUEST' | 'NOT_FOUND' | 'CONFLICT', message: string) {
    super(message);
    this.name = 'ContextError';
  }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort()
      .map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
  }
  return value;
}

/** Digest of a request with sorted keys, used to tell a resend from a different request with the same key. */
export function requestDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}
