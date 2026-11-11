import { openDatabase } from '@ruple/platform-server';
import * as schema from './db/schema';

export * from './db/schema';
export * from './types';
export * from './errors';
export * from './service';
export * from './memory-store';
export * from './drizzle-store';
export * from './outbox';

// 이 서비스가 소유한 ruple_interaction의 Drizzle 스키마와 pool·ready()·close()를 제공합니다.
export function createDatabase(connectionString: string) {
  return openDatabase(connectionString, schema, 'ruple_interaction');
}
