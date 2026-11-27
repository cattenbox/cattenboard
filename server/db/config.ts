export const DEFAULT_LOCAL_DATABASE_URL = 'postgres://whiteboard:whiteboard@localhost:5432/whiteboard';

export function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.DATABASE_URL?.trim() || DEFAULT_LOCAL_DATABASE_URL;
}

/**
 * Direct (unpooled) connection string for DDL migrations, Drizzle Kit, and dumps.
 * Falls back to `DATABASE_URL` when `DIRECT_URL` is unset or blank (e.g. Docker Compose `${DIRECT_URL:-}`).
 */
export function resolveDirectDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.DIRECT_URL?.trim() || resolveDatabaseUrl(env);
}

export function resolvePoolOptions(env: NodeJS.ProcessEnv = process.env) {
  return {
    connectionString: resolveDatabaseUrl(env),
    // Client-side timers stay compatible with PgBouncer-style poolers (e.g. Neon `-pooler`)
    // that reject unknown startup parameters.
    connectionTimeoutMillis: parsePositiveInt(env.DB_CONNECT_TIMEOUT_MS, 10_000),
    query_timeout: parsePositiveInt(env.DB_QUERY_TIMEOUT_MS, 20_000),
    max: parsePositiveInt(env.DB_POOL_MAX, 10),
    // Releasing idle clients promptly allows Neon compute to scale to zero when unused.
    idleTimeoutMillis: parsePositiveInt(env.DB_IDLE_TIMEOUT_MS, 10_000),
  };
}
