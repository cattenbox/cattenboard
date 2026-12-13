import { sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

type Cursor = { time: string; id: string };

export function parseProjectList(query: Record<string, string>) {
  const { limit, cursor, includeReferences } = query;
  if (limit !== undefined && (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 100)) return null;
  if (includeReferences !== undefined && !['true', 'false'].includes(includeReferences)) return null;

  let after: Cursor | undefined;
  if (cursor !== undefined) {
    if (!/^[\w-]{1,1024}$/.test(cursor)) return null;
    try {
      const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (!Array.isArray(parsed) || parsed.length !== 2) return null;
      const [time, id] = parsed;
      if (typeof time !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(time)) return null;
      if (time.startsWith('0000') || new Date(time).toISOString() !== time.slice(0, 23) + 'Z') return null;
      if (typeof id !== 'string' || !id || id.includes('\0')) return null;
      after = { time, id };
    } catch {
      return null;
    }
  }
  return {
    // Unpaged clients still expect the whole project and no cursor field.
    limit: limit !== undefined ? Number(limit) : after ? 40 : undefined,
    includeReferences: includeReferences !== 'false',
    after,
  };
}

// PostgreSQL keeps microseconds. Passing the cursor through a JS Date would
// truncate it and skip rows written within the same millisecond.
export function cursorTime(updatedAt: AnyPgColumn) {
  return sql<string>`to_char(${updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function afterCursor(updatedAt: AnyPgColumn, id: AnyPgColumn, cursor?: Cursor) {
  if (!cursor) return undefined;
  return sql`(${updatedAt}, ${id}) < (${cursor.time}::timestamptz, ${cursor.id})`;
}

export function projectListPage<T extends { cursorTime?: string }>(
  rows: T[],
  limit: number | undefined,
  getId: (row: T) => string,
) {
  if (limit === undefined) return { items: rows, pagination: {} };
  if (rows.length <= limit) return { items: rows, pagination: { nextCursor: null } };
  const last = rows[limit - 1];
  if (!last.cursorTime) throw new Error('Missing cursor timestamp');
  const nextCursor = Buffer.from(JSON.stringify([last.cursorTime, getId(last)])).toString('base64url');
  return { items: rows.slice(0, limit), pagination: { nextCursor } };
}
