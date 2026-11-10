import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from './index';

const url = 'postgresql://user:pass@127.0.0.1:1/ruple_context';

describe('database connection limit', () => {
  let resource: ReturnType<typeof createDatabase> | undefined;
  afterEach(async () => { await resource?.close(); resource = undefined; });

  it('keeps the platform default unless a limit is given', () => {
    resource = createDatabase(url);
    expect(resource.pool.options.max).toBe(5);
  });

  it('applies the configured limit', () => {
    resource = createDatabase(url, '2');
    expect(resource.pool.options.max).toBe(2);
  });

  it.each(['0', '-1', '1.5', 'many'])('refuses %s', (value) => {
    expect(() => createDatabase(url, value)).toThrow('CONTEXT_DATABASE_MAX_CONNECTIONS');
  });
});
