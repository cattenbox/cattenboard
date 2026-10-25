import { describe, expect, test } from 'bun:test';
import {
  applyShareReset,
  applyShareToggle,
  buildPublicBoardPath,
  canReadSharedArticle,
  createBoardShareId,
  extractArticleIds,
  isBoardShareId,
  isBoardShared,
  serializeBoardShare,
  type BoardShareState,
} from './publicBoards';

const unshared: BoardShareState = { publicShareId: null, sharedAt: null, shareIncludesArticles: false };
const now = new Date('2026-10-25T00:00:00.000Z');
const fixedId = () => 'board_' + 'a'.repeat(32);

describe('board share ids', () => {
  test('creates ids that pass validation', () => {
    const id = createBoardShareId();
    expect(id).toMatch(/^board_[a-f0-9]{32}$/);
    expect(isBoardShareId(id)).toBe(true);
  });

  test('rejects malformed ids', () => {
    expect(isBoardShareId('board_123')).toBe(false);
    expect(isBoardShareId('article_' + 'a'.repeat(32))).toBe(false);
    expect(isBoardShareId('board_' + 'A'.repeat(32))).toBe(false);
  });

  test('builds encoded public paths', () => {
    expect(buildPublicBoardPath('board_id with space')).toBe('/public/boards/board_id%20with%20space');
  });
});

describe('applyShareToggle', () => {
  test('enabling an unshared board creates an id and sets sharedAt', () => {
    const next = applyShareToggle(unshared, { enabled: true }, now, fixedId);
    expect(next).toEqual({ publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: false });
    expect(isBoardShared(next)).toBe(true);
  });

  test('disabling keeps the id but clears sharedAt', () => {
    const shared = applyShareToggle(unshared, { enabled: true }, now, fixedId);
    const next = applyShareToggle(shared, { enabled: false }, now);
    expect(next.publicShareId).toBe(fixedId());
    expect(next.sharedAt).toBeNull();
    expect(isBoardShared(next)).toBe(false);
  });

  test('re-enabling reuses the previous id', () => {
    const disabled: BoardShareState = { publicShareId: fixedId(), sharedAt: null, shareIncludesArticles: true };
    const next = applyShareToggle(disabled, { enabled: true }, now, () => 'board_' + 'b'.repeat(32));
    expect(next.publicShareId).toBe(fixedId());
    expect(next.shareIncludesArticles).toBe(true);
  });

  test('enabling an already shared board keeps the original sharedAt', () => {
    const earlier = new Date('2026-01-01T00:00:00.000Z');
    const shared: BoardShareState = { publicShareId: fixedId(), sharedAt: earlier, shareIncludesArticles: false };
    expect(applyShareToggle(shared, { enabled: true }, now).sharedAt).toBe(earlier);
  });

  test('includeArticles updates only when provided', () => {
    const shared: BoardShareState = { publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: false };
    expect(applyShareToggle(shared, { enabled: true, includeArticles: true }, now).shareIncludesArticles).toBe(true);
    expect(applyShareToggle({ ...shared, shareIncludesArticles: true }, { enabled: true }, now).shareIncludesArticles).toBe(true);
  });
});

describe('applyShareReset', () => {
  test('replaces the id and preserves the rest', () => {
    const shared: BoardShareState = { publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: true };
    const next = applyShareReset(shared, () => 'board_' + 'c'.repeat(32));
    expect(next).toEqual({ publicShareId: 'board_' + 'c'.repeat(32), sharedAt: now, shareIncludesArticles: true });
  });
});

describe('serializeBoardShare', () => {
  test('returns a path only when shared', () => {
    const shared: BoardShareState = { publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: false };
    expect(serializeBoardShare(shared)).toEqual({
      publicShareId: fixedId(),
      sharedAt: now.toISOString(),
      shareIncludesArticles: false,
      publicPath: `/public/boards/${fixedId()}`,
    });
    expect(serializeBoardShare({ ...shared, sharedAt: null }).publicPath).toBeNull();
  });
});

describe('extractArticleIds', () => {
  test('collects unique article ids from article shapes only', () => {
    const snapshot = {
      shapes: [
        { id: '1', type: 'article', articleId: 'a1' },
        { id: '2', type: 'article', articleId: 'a1' },
        { id: '3', type: 'article', articleId: 'a2' },
        { id: '4', type: 'sticky', articleId: 'not-an-article' },
        { id: '5', type: 'article' },
        { id: '6', type: 'article', articleId: 42 },
        null,
      ],
    };
    expect([...extractArticleIds(snapshot)].sort()).toEqual(['a1', 'a2']);
  });

  test('tolerates malformed snapshots', () => {
    expect(extractArticleIds(null).size).toBe(0);
    expect(extractArticleIds({}).size).toBe(0);
    expect(extractArticleIds({ shapes: 'nope' }).size).toBe(0);
  });
});

describe('canReadSharedArticle', () => {
  const snapshot = { shapes: [{ id: '1', type: 'article', articleId: 'a1' }] };
  const readable = { publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: true, snapshot };

  test('allows referenced articles on a shared board with the toggle on', () => {
    expect(canReadSharedArticle(readable, 'a1')).toBe(true);
  });

  test('denies when the board is not shared', () => {
    expect(canReadSharedArticle({ ...readable, sharedAt: null }, 'a1')).toBe(false);
  });

  test('denies when the article toggle is off', () => {
    expect(canReadSharedArticle({ ...readable, shareIncludesArticles: false }, 'a1')).toBe(false);
  });

  test('denies articles not referenced by the snapshot', () => {
    expect(canReadSharedArticle(readable, 'a2')).toBe(false);
  });
});
