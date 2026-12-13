import { expect, test } from 'bun:test';
import { boardFromArticle } from '../src/features/articles/articleLink';
import { buildBoardIndex, searchBoardItems } from '../src/features/board/boardSearch';
import { makeRectShape } from '../e2e/helpers/rectangle';
import type { BoardShape } from '../src/types';

test('returning to the source board preserves access without passing it to unrelated embeds', () => {
  const origin = { boardId: 'team', owner: 'org-1', share: 'example' };
  expect(boardFromArticle('team', origin)).toEqual({
    to: '/boards/$boardId', params: { boardId: 'team' }, search: { owner: 'org-1', share: 'example' },
  });
  expect(boardFromArticle('embed', origin).search).toEqual({});
  expect(boardFromArticle('team', { share: 'example' }).search).toEqual({});
});

test('finds visible text on the current board without indexing asset URLs or private IDs', () => {
  const shapes: BoardShape[] = [
    makeRectShape('secret', { text: '设计文档' }),
    { id: 'photo', type: 'image', src: 'data:image/png;base64,private', name: '设计图', x: 1, y: 1, width: 2, height: 2, opacity: 1 },
    { id: 'article', type: 'article', title: 'Release Plan', excerpt: 'Details for May', articleId: 'doc', x: 5, y: 5, width: 100, height: 60 },
    { id: 'arrow', type: 'connector', label: 'Delivery', points: [0, 0, 42, 42], stroke: 'black', strokeWidth: 1 },
  ];
  const index = buildBoardIndex(shapes);
  const ids = (query: string) => searchBoardItems(index, query).map(item => item.id);
  expect(ids('  ')).toEqual([]);
  expect(ids('设计')).toEqual(['secret', 'photo']);
  expect(ids('MAY   release')).toEqual(['article']);
  expect(ids('delivery')).toEqual(['arrow']);
  expect(ids('private')).toEqual([]);
  expect(ids('secret')).toEqual([]);
});

test('older boards with malformed or missing labels still support search', () => {
  const shapes = JSON.parse('[{"type":"sticky","text":42},{"id":"file","type":"pdfPage","excerptText":"ＡＢＣ"}]');
  expect(searchBoardItems(buildBoardIndex(shapes), 'abc').map(item => item.id)).toEqual(['file']);
});

test('bounded results include an exact match at the end of a large board and preserve ties', () => {
  const shapes = Array.from({ length: 10_000 }, (_, i) => makeRectShape(String(i), { text: 'Map reference ' + i }));
  shapes.push(makeRectShape('last', { text: 'MAP' }));
  const matches = searchBoardItems(buildBoardIndex(shapes), 'map', 3);
  expect(matches.map(item => item.id)).toEqual(['last', '0', '1']);
});
