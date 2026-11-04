import { openDatabase } from '@ruple/platform-server';
import * as schema from './db/schema';
export * from './db/schema';

// Lifecycle and the business schema are owned by this service.
export function createDatabase(connectionString: string) {
  return openDatabase(connectionString, schema, 'ruple_context');
}
