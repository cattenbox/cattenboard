import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_LOCAL_DATABASE_URL,
  parsePositiveInt,
  resolveDatabaseUrl,
  resolveDirectDatabaseUrl,
  resolvePoolOptions,
} from '../server/db/config';

describe('database configuration helpers', () => {
  test('parsePositiveInt handles unset, blank, invalid, and valid values', () => {
    expect(parsePositiveInt(undefined, 10)).toBe(10);
    expect(parsePositiveInt('', 10)).toBe(10);
    expect(parsePositiveInt('   ', 10)).toBe(10);
    expect(parsePositiveInt('0', 10)).toBe(10);
    expect(parsePositiveInt('-5', 10)).toBe(10);
    expect(parsePositiveInt('abc', 10)).toBe(10);
    expect(parsePositiveInt('25', 10)).toBe(25);
    expect(parsePositiveInt('15.9', 10)).toBe(15);
  });

  test('resolveDatabaseUrl trims value and falls back to local default', () => {
    expect(resolveDatabaseUrl({})).toBe(DEFAULT_LOCAL_DATABASE_URL);
    expect(resolveDatabaseUrl({ DATABASE_URL: '' })).toBe(DEFAULT_LOCAL_DATABASE_URL);
    expect(resolveDatabaseUrl({ DATABASE_URL: '   ' })).toBe(DEFAULT_LOCAL_DATABASE_URL);
    expect(
      resolveDatabaseUrl({ DATABASE_URL: '  postgresql://user:pass@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full  ' }),
    ).toBe('postgresql://user:pass@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full');
  });

  test('resolveDirectDatabaseUrl prefers non-empty DIRECT_URL and safely falls back when blank', () => {
    const pooled = 'postgresql://user:pass@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full';
    const direct = 'postgresql://user:pass@ep-x.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full';

    expect(resolveDirectDatabaseUrl({ DATABASE_URL: pooled, DIRECT_URL: direct })).toBe(direct);
    expect(resolveDirectDatabaseUrl({ DATABASE_URL: pooled, DIRECT_URL: `  ${direct}  ` })).toBe(direct);
    // Docker Compose `${DIRECT_URL:-}` passes empty string when unset.
    expect(resolveDirectDatabaseUrl({ DATABASE_URL: pooled, DIRECT_URL: '' })).toBe(pooled);
    expect(resolveDirectDatabaseUrl({ DATABASE_URL: pooled, DIRECT_URL: '   ' })).toBe(pooled);
    expect(resolveDirectDatabaseUrl({ DATABASE_URL: pooled })).toBe(pooled);
    expect(resolveDirectDatabaseUrl({})).toBe(DEFAULT_LOCAL_DATABASE_URL);
  });

  test('resolvePoolOptions applies defaults and overrides for timeouts and pool sizing', () => {
    expect(resolvePoolOptions({})).toEqual({
      connectionString: DEFAULT_LOCAL_DATABASE_URL,
      connectionTimeoutMillis: 10_000,
      query_timeout: 20_000,
      max: 10,
      idleTimeoutMillis: 10_000,
    });

    expect(
      resolvePoolOptions({
        DATABASE_URL: 'postgresql://u:p@host/db?sslmode=verify-full',
        DB_CONNECT_TIMEOUT_MS: '5000',
        DB_QUERY_TIMEOUT_MS: '15000',
        DB_POOL_MAX: '20',
        DB_IDLE_TIMEOUT_MS: '30000',
      }),
    ).toEqual({
      connectionString: 'postgresql://u:p@host/db?sslmode=verify-full',
      connectionTimeoutMillis: 5_000,
      query_timeout: 15_000,
      max: 20,
      idleTimeoutMillis: 30_000,
    });

    // Blank strings from compose templates should not zero out pool/timeout settings.
    expect(
      resolvePoolOptions({
        DATABASE_URL: 'postgresql://u:p@host/db?sslmode=verify-full',
        DB_CONNECT_TIMEOUT_MS: '',
        DB_QUERY_TIMEOUT_MS: '',
        DB_POOL_MAX: '',
        DB_IDLE_TIMEOUT_MS: '',
      }),
    ).toEqual({
      connectionString: 'postgresql://u:p@host/db?sslmode=verify-full',
      connectionTimeoutMillis: 10_000,
      query_timeout: 20_000,
      max: 10,
      idleTimeoutMillis: 10_000,
    });
  });
});
