import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

const { Pool } = pg;

// Without these, an unreachable database makes every request hang until the
// platform's proxy gives up — the failure shows up as an opaque 502 instead of
// a database error. Both are client-side timers, so they stay compatible with
// PgBouncer-style poolers that reject unknown startup parameters.
const CONNECT_TIMEOUT_MS = Number(process.env.DB_CONNECT_TIMEOUT_MS ?? 10_000);
const QUERY_TIMEOUT_MS = Number(process.env.DB_QUERY_TIMEOUT_MS ?? 20_000);

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://whiteboard:whiteboard@localhost:5432/whiteboard',
  connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  query_timeout: QUERY_TIMEOUT_MS,
});

// An idle client erroring (pooler restart, network blip) emits on the pool;
// unhandled, it takes the process down.
pool.on('error', (error) => {
  console.error('[db] idle client error', error);
});

export const db = drizzle(pool, { schema });
