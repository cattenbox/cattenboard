import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { parsePositiveInt, resolveDirectDatabaseUrl } from './config';

const { Pool } = pg;

// Use DIRECT_URL (unpooled) when provided so DDL migrations bypass PgBouncer/Neon pooler,
// falling back safely to DATABASE_URL when DIRECT_URL is unset or empty.
const migrationPool = new Pool({
  connectionString: resolveDirectDatabaseUrl(),
  connectionTimeoutMillis: parsePositiveInt(process.env.DB_CONNECT_TIMEOUT_MS, 10_000),
  max: 1,
});

migrationPool.on('error', (error) => {
  console.error('[db:migrate] idle client error', error);
});

const migrationDb = drizzle(migrationPool);

try {
  await migrate(migrationDb, { migrationsFolder: './drizzle' });
  console.log('Database migrations applied.');
} finally {
  await migrationPool.end();
}
