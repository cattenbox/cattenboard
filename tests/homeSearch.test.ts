import { describe, expect, test } from 'bun:test';
import {
  HOME_SEARCH_ICON_BUBBLE_SIZE,
  buildWorkspaceSearchUrl,
  homeSearchGooeyGeometry,
} from '../src/features/home/search';

describe('home workspace search', () => {
  test('builds a scoped search URL with the encoded query', () => {
    expect(
      buildWorkspaceSearchUrl('http://localhost:8787/', {
        workspaceId: 'org_123',
        projectId: 'project a',
        query: '三亚 路线',
      }),
    ).toBe('http://localhost:8787/search?workspaceId=org_123&projectId=project+a&q=%E4%B8%89%E4%BA%9A+%E8%B7%AF%E7%BA%BF');
  });

  test('does not build a URL for an empty query or missing endpoint', () => {
    expect(buildWorkspaceSearchUrl('', { workspaceId: 'org_123', projectId: 'default', query: '三亚' })).toBeUndefined();
    expect(buildWorkspaceSearchUrl('http://localhost:8787', { workspaceId: 'org_123', projectId: 'default', query: '  ' })).toBeUndefined();
  });

  test('keeps typed text clear of the gooey search icon bubble', () => {
    expect(homeSearchGooeyGeometry.expandedOffset).toBeGreaterThanOrEqual(HOME_SEARCH_ICON_BUBBLE_SIZE);
    expect(homeSearchGooeyGeometry.rootClassName).toContain('460px');
  });
});
