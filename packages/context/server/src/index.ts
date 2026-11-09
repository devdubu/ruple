import { openDatabase } from '@ruple/platform-server';
import * as schema from './db/schema';
export * from './db/schema';
export * from './proposal/proposal-service';
export type { Modification, ResponseRequest, ResponseResult } from './proposal/respond-to-proposal';
export type { ProposalView } from './proposal/read-proposals';
export { ContextError, type Clock, type Principal } from './runtime-types';

// Lifecycle and the business schema are owned by this service.
export function createDatabase(connectionString: string) {
  return openDatabase(connectionString, schema, 'ruple_context');
}
