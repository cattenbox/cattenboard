import { sql } from 'drizzle-orm';
import { boards } from './db/schema';

/**
 * Only the article ids travel over the wire, not the snapshot (which may still
 * contain embedded image data URLs on boards that have not been migrated).
 *
 * Semantics intentionally mirror `extractReferencedArticleIds` in lib/validation.ts:
 *   - non-array / missing `shapes` yields []
 *   - non-object elements are skipped, as are shapes without type === 'article'
 *   - `articleId` must be a non-empty string (arrays/objects are not strings)
 * `strict` prevents lax-mode auto-unwrapping, and `silent` yields [] for
 * malformed roots. Predicate errors make an element unknown (skipped), so a
 * malformed element never discards the other shapes' ids.
 */
export function referencedArticleIdsExpression() {
  return sql<string[]>`jsonb_path_query_array(
    ${boards.snapshot},
    'strict $.shapes[*] ? (@.type == "article" && @.articleId.type() == "string" && @.articleId != "").articleId',
    '{}'::jsonb,
    true
  )`;
}

/** Dedupe in snapshot order while discarding malformed rows returned by SQL. */
export function normalizeReferencedArticleIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  for (const articleId of value) {
    if (typeof articleId === 'string' && articleId !== '') ids.add(articleId);
  }
  return [...ids];
}
