import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { resolvePoolOptions } from './config';
import * as schema from './schema';

const { Pool } = pg;

// Without client-side timeouts, an unreachable database makes every request hang
// until the platform's proxy gives up — surfacing as an opaque 502 instead of a
// database error. Client-side timers stay compatible with PgBouncer-style poolers
// (such as Neon `-pooler`) that reject unknown startup parameters.
export const pool = new Pool(resolvePoolOptions());

// An idle client erroring (pooler restart, Neon scale-to-zero suspend, network blip)
// emits on the pool; unhandled, it takes the process down.
pool.on('error', (error) => {
  console.error('[db] idle client error', error);
});

export const db = drizzle(pool, { schema });
