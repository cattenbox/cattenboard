import { describe, expect, test } from 'bun:test';
import { filterSearchCandidates, normalizeSearchQuery } from './search';

describe('workspace search helpers', () => {
  test('normalizes search text for stable backend matching', () => {
    expect(normalizeSearchQuery('  三亚   Travel  ')).toBe('三亚 travel');
    expect(normalizeSearchQuery('')).toBe('');
  });

  test('matches boards, articles, images, and agents from their searchable fields', () => {
    const results = filterSearchCandidates(
      [
        {
          kind: 'board',
          id: 'board-1',
          title: '三亚旅行计划',
          description: '路线画布',
          fields: ['每日路线', '海边'],
          updatedAt: '2026-05-28T08:00:00.000Z',
        },
        {
          kind: 'article',
          id: 'article-1',
          title: '旅行预算说明',
          description: '三亚交通与餐饮预算',
          fields: ['住宿建议'],
          updatedAt: '2026-05-28T07:00:00.000Z',
        },
        {
          kind: 'image',
          id: 'asset-1',
          title: '海滩参考图',
          description: '三亚海边日落',
          fields: ['image/png'],
          updatedAt: '2026-05-28T06:00:00.000Z',
        },
        {
          kind: 'agent',
          id: 'agent-1',
          title: '旅行助手',
          description: '擅长三亚路线规划',
          fields: ['预算、景点、交通'],
          updatedAt: '2026-05-28T05:00:00.000Z',
        },
        {
          kind: 'board',
          id: 'board-2',
          title: '系统架构',
          description: '工程图',
          fields: ['服务边界'],
          updatedAt: '2026-05-27T08:00:00.000Z',
        },
      ],
      '三亚',
    );

    expect(results.map((result) => result.kind)).toEqual(['board', 'article', 'image', 'agent']);
    expect(results[0]).toMatchObject({ kind: 'board', id: 'board-1', title: '三亚旅行计划' });
  });
});
