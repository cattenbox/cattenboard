import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { messages } from '../src/i18n';
import { computeMarkdownDiffBlocks } from '../src/features/collaboration/draftDiffEngine';
import { ArticleDiffView } from '../src/features/articles/components/ArticleDiffView';
import type { ArticleDraftDiffEntry } from '../src/types/drafts';

describe('ArticleDiffView & Markdown Rich Diff (AC-14)', () => {
  test('computeMarkdownDiffBlocks computes exact added, removed, and unchanged lines with line numbers', () => {
    const base = ['# Architecture', '', 'Use single-region Postgres.', 'Old caching layer.'].join('\n');
    const draft = [
      '# Architecture',
      '',
      'Use Neon Postgres with RLS.',
      'Add Redis RoomBus abstraction.',
      'Old caching layer.',
    ].join('\n');

    const result = computeMarkdownDiffBlocks(base, draft);
    expect(result.stats).toEqual({ added: 2, removed: 1, unchanged: 3 });

    const removed = result.lines.filter((l) => l.kind === 'removed');
    const added = result.lines.filter((l) => l.kind === 'added');
    expect(removed).toHaveLength(1);
    expect(removed[0]?.text).toBe('Use single-region Postgres.');
    expect(removed[0]?.baseLineNumber).toBe(3);
    expect(removed[0]?.draftLineNumber).toBeNull();

    expect(added.map((l) => l.text)).toEqual([
      'Use Neon Postgres with RLS.',
      'Add Redis RoomBus abstraction.',
    ]);
    expect(added[0]?.baseLineNumber).toBeNull();
    expect(added[0]?.draftLineNumber).toBe(3);
  });

  test('ArticleDiffView renders inline green/red diff blocks, title diff, and include-in-merge toggle', () => {
    const entry: ArticleDraftDiffEntry = {
      articleId: 'art_rfc_1',
      baseTitle: 'Draft Spec v1',
      title: 'Production Architecture Spec v2',
      baseMarkdown: '## Overview\nLegacy polling sync\nShared footer',
      draftMarkdown: '## Overview\nReal-time Yjs WebSocket sync\nThree-way draft merge\nShared footer',
    };

    const htmlEn = renderToStaticMarkup(
      React.createElement(ArticleDiffView, {
        entry,
        accepted: true,
        canToggle: true,
        t: messages.en,
        onToggleAccepted: () => {},
        onClose: () => {},
      }),
    );

    expect(htmlEn).toContain('data-slot="article-diff-view"');
    expect(htmlEn).toContain('data-slot="article-title-diff"');
    expect(htmlEn).toContain('Draft Spec v1');
    expect(htmlEn).toContain('Production Architecture Spec v2');
    expect(htmlEn).toContain('data-diff-line-kind="removed"');
    expect(htmlEn).toContain('Legacy polling sync');
    expect(htmlEn).toContain('data-diff-line-kind="added"');
    expect(htmlEn).toContain('Real-time Yjs WebSocket sync');
    expect(htmlEn).toContain('Three-way draft merge');
    expect(htmlEn).toContain('bg-emerald-500/12');
    expect(htmlEn).toContain('bg-rose-500/12');
    expect(htmlEn).toContain('+2 / -1 lines');
    expect(htmlEn).toContain('Include in merge');

    const htmlZh = renderToStaticMarkup(
      React.createElement(ArticleDiffView, {
        entry,
        accepted: false,
        canToggle: true,
        t: messages.zh,
        onToggleAccepted: () => {},
      }),
    );
    expect(htmlZh).toContain('纳入本次合并');
    expect(htmlZh).toContain('+2 / -1 行');
  });

  test('ArticleDiffView renders empty state when markdown has no lines', () => {
    const entry: ArticleDraftDiffEntry = {
      articleId: 'art_empty',
      title: 'Empty Article',
      baseMarkdown: '',
      draftMarkdown: '',
    };

    const html = renderToStaticMarkup(
      React.createElement(ArticleDiffView, {
        entry,
        accepted: true,
        t: messages.en,
      }),
    );
    expect(html).toContain(messages.en.articleDiffNoChanges);
  });
});
