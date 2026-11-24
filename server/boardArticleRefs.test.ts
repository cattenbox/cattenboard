import { describe, expect, test } from 'bun:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import { normalizeReferencedArticleIds, referencedArticleIdsExpression } from './boardArticleRefs';

// Reference implementation of the SQL expression's contract, copied from
// server/lib/validation.ts#extractReferencedArticleIds (not imported: that
// module creates a database Pool on import).
function reference(snapshot: unknown): string[] {
  if (!snapshot || typeof snapshot !== 'object') return [];
  const shapes = (snapshot as { shapes?: unknown }).shapes;
  if (!Array.isArray(shapes)) return [];
  return Array.from(
    new Set(
      shapes
        .map((shape) => {
          if (!shape || typeof shape !== 'object') return undefined;
          const candidate = shape as { type?: unknown; articleId?: unknown };
          return candidate.type === 'article' && typeof candidate.articleId === 'string' ? candidate.articleId : undefined;
        })
        .filter((articleId): articleId is string => Boolean(articleId)),
    ),
  );
}

describe('normalizeReferencedArticleIds', () => {
  test('matches the snapshot traversal rule, including ordering', () => {
    const snapshot = {
      shapes: [
        { type: 'article', articleId: 'b' },
        { type: 'article', articleId: 'a' },
        { type: 'article', articleId: 'b' },
        { type: 'sticky', articleId: 'no' },
        { type: 'article' },
        { type: 'article', articleId: '' },
        { type: 'article', articleId: 42 },
        { type: 'article', articleId: ['nested'] },
        null,
        7,
        'text',
      ],
    };
    expect(normalizeReferencedArticleIds(['b', 'a', 'b'])).toEqual(reference(snapshot));
  });

  test('rejects malformed values from the SQL projection', () => {
    expect(normalizeReferencedArticleIds(null)).toEqual([]);
    expect(normalizeReferencedArticleIds('a')).toEqual([]);
    expect(normalizeReferencedArticleIds({})).toEqual([]);
    expect(normalizeReferencedArticleIds([null, 1, true, {}, [], '', 'ok'])).toEqual(['ok']);
  });

  test('the SQL keeps the strict-mode predicates in place', () => {
    const { sql: text, params } = new PgDialect().sqlToQuery(referencedArticleIdsExpression());
    expect(params).toEqual([]);
    // The fragment is trusted, server-owned SQL, not client input.
    expect(text).toContain('strict $.shapes[*]');
    expect(text).toContain('@.type == "article"');
    expect(text).toContain('@.articleId.type() == "string"');
    expect(text).toContain('@.articleId != ""');
  });
});
