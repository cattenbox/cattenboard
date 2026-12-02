import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as Y from 'yjs';
import { messages } from '../src/i18n';
import { Toolbar } from '../src/components/Toolbar';
import { Topbar } from '../src/components/Topbar';
import {
  applyMinimalYTextDiff,
  shouldSeedCollabInitialDraft,
} from '../src/features/articles/articleCollabHelpers';
import { ArticleFindReplaceBar } from '../src/features/articles/components/ArticleFindReplaceBar';
import {
  canDeleteCommentItem,
  mergeFetchedCommentsWithLiveState,
} from '../src/features/board/components/CommentPinsLayer';
import { VersionHistoryDrawer } from '../src/features/board/components/VersionHistoryDrawer';
import type { BoardCommentItem } from '../src/types';

function makeComment(overrides: Partial<BoardCommentItem> & { commentId: string }): BoardCommentItem {
  return {
    boardId: 'board_1',
    parentCommentId: null,
    targetShapeId: null,
    x: 100,
    y: 100,
    body: 'Comment text',
    authorUserId: 'user_author',
    authorName: 'Author',
    reaction: null,
    resolvedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('PR #70 P1 #3 & P2: Collaborative ArticleEditor minimal title diff, initialDraft seeding & read-only find/replace', () => {
  test('applyMinimalYTextDiff merges concurrent title edits without duplicating text', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const titleA = docA.getText('title');
    const titleB = docB.getText('title');

    titleA.insert(0, 'Roadmap');
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    // Peer A prepends "Q4 " and Peer B appends " 2026" concurrently BEFORE syncing
    expect(applyMinimalYTextDiff(titleA, 'Q4 Roadmap')).toBe(true);
    expect(applyMinimalYTextDiff(titleB, 'Roadmap 2026')).toBe(true);

    // Sync updates bidirectionally
    const updateA = Y.encodeStateAsUpdate(docA);
    const updateB = Y.encodeStateAsUpdate(docB);
    Y.applyUpdate(docA, updateB);
    Y.applyUpdate(docB, updateA);

    // Clean merge with ZERO duplication!
    expect(titleA.toString()).toBe('Q4 Roadmap 2026');
    expect(titleB.toString()).toBe('Q4 Roadmap 2026');

    // No-op when unchanged
    expect(applyMinimalYTextDiff(titleA, 'Q4 Roadmap 2026')).toBe(false);

    docA.destroy();
    docB.destroy();
  });

  test('shouldSeedCollabInitialDraft seeds empty collaborative Y.Doc once and never duplicates existing articles', () => {
    expect(
      shouldSeedCollabInitialDraft({
        hasInitialDraft: true,
        readOnly: false,
        articleLoading: false,
        alreadySeededKey: null,
        draftKey: 'art_1:Synthesized Notes',
        yTitleLength: 0,
        editorIsEmpty: true,
      }),
    ).toBe(true);

    // Already seeded once -> never seed again
    expect(
      shouldSeedCollabInitialDraft({
        hasInitialDraft: true,
        readOnly: false,
        articleLoading: false,
        alreadySeededKey: 'art_1:Synthesized Notes',
        draftKey: 'art_1:Synthesized Notes',
        yTitleLength: 0,
        editorIsEmpty: true,
      }),
    ).toBe(false);

    // Non-empty existing collaborative article -> never overwrite
    expect(
      shouldSeedCollabInitialDraft({
        hasInitialDraft: true,
        readOnly: false,
        articleLoading: false,
        alreadySeededKey: null,
        draftKey: 'art_1:Synthesized Notes',
        yTitleLength: 10,
        editorIsEmpty: false,
      }),
    ).toBe(false);

    // Read-only viewer -> never seed
    expect(
      shouldSeedCollabInitialDraft({
        hasInitialDraft: true,
        readOnly: true,
        articleLoading: false,
        alreadySeededKey: null,
        draftKey: 'art_1:Synthesized Notes',
        yTitleLength: 0,
        editorIsEmpty: true,
      }),
    ).toBe(false);
  });

  test('ArticleFindReplaceBar hides replace controls in readOnly mode while keeping find input', () => {
    const fakeEditor = {
      isEditable: false,
      state: {
        doc: {
          descendants: () => {},
        },
        tr: {},
      },
      view: { dispatch: () => {} },
    } as never;

    const readOnlyHtml = renderToStaticMarkup(
      React.createElement(ArticleFindReplaceBar, {
        editor: fakeEditor,
        docVersion: 1,
        readOnly: true,
        onClose: () => {},
        t: messages.en,
      }),
    );

    expect(readOnlyHtml).toContain(messages.en.articleFindPlaceholder);
    expect(readOnlyHtml).not.toContain('data-slot="article-replace-controls"');
    expect(readOnlyHtml).not.toContain(messages.en.articleReplacePlaceholder);

    const editableEditor = { ...fakeEditor, isEditable: true } as never;
    const editableHtml = renderToStaticMarkup(
      React.createElement(ArticleFindReplaceBar, {
        editor: editableEditor,
        docVersion: 1,
        readOnly: false,
        onClose: () => {},
        t: messages.en,
      }),
    );
    expect(editableHtml).toContain('data-slot="article-replace-controls"');
    expect(editableHtml).toContain(messages.en.articleReplacePlaceholder);
  });
});

describe('PR #70 Comments Layer & Read-Only Lockdown fixes', () => {
  test('canDeleteCommentItem allows owner/editor to delete others comments on cloud boards and blocks viewers', () => {
    // Owner / Editor on cloud board (even when boardOwnerId is set) can delete another user's comment
    expect(
      canDeleteCommentItem({
        isSignedIn: true,
        canComment: true,
        canDeleteAnyComment: true,
        userId: 'user_owner',
        authorUserId: 'user_guest',
      }),
    ).toBe(true);

    // Commenter can delete ONLY their own comment
    expect(
      canDeleteCommentItem({
        isSignedIn: true,
        canComment: true,
        canDeleteAnyComment: false,
        userId: 'user_commenter',
        authorUserId: 'user_commenter',
      }),
    ).toBe(true);
    expect(
      canDeleteCommentItem({
        isSignedIn: true,
        canComment: true,
        canDeleteAnyComment: false,
        userId: 'user_commenter',
        authorUserId: 'user_other',
      }),
    ).toBe(false);

    // Viewer (canComment: false) CANNOT delete even their own past comment
    expect(
      canDeleteCommentItem({
        isSignedIn: true,
        canComment: false,
        canDeleteAnyComment: false,
        userId: 'user_viewer',
        authorUserId: 'user_viewer',
      }),
    ).toBe(false);
  });

  test('mergeFetchedCommentsWithLiveState tombstones prevent stale GET from resurrecting WS-deleted comments and replies', () => {
    const root1 = makeComment({ commentId: 'c1', body: 'Deleted root' });
    const reply1 = makeComment({ commentId: 'c1_reply', parentCommentId: 'c1', body: 'Cascade reply' });
    const root2 = makeComment({ commentId: 'c2', body: 'Surviving root' });
    const liveNew = makeComment({ commentId: 'c3', body: 'Created live via WS' });

    const deletedIds = new Set(['c1']);
    const merged = mergeFetchedCommentsWithLiveState(
      [root1, reply1, root2],
      [root2, liveNew],
      deletedIds,
      true,
    );

    const ids = merged.map((c) => c.commentId);
    expect(ids).not.toContain('c1');
    expect(ids).not.toContain('c1_reply');
    expect(ids).toContain('c2');
    expect(ids).toContain('c3');
  });

  test('Toolbar shows Comment Pin button for commenter (readOnly + canComment) and hides it for viewer', () => {
    const commenterHtml = renderToStaticMarkup(
      React.createElement(Toolbar, {
        activeTool: 'hand',
        t: messages.en,
        onToolChange: () => {},
        toolLocked: false,
        onToolLockChange: () => {},
        onImageInsert: () => {},
        onArticleInsert: () => {},
        readOnly: true,
        canComment: true,
        placingComment: false,
        onTogglePlacingComment: () => {},
      }),
    );
    expect(commenterHtml).toContain('data-slot="toolbar-comment-pin-button"');
    expect(commenterHtml).toContain(messages.en.placeCommentPin);

    const viewerHtml = renderToStaticMarkup(
      React.createElement(Toolbar, {
        activeTool: 'hand',
        t: messages.en,
        onToolChange: () => {},
        toolLocked: false,
        onToolLockChange: () => {},
        onImageInsert: () => {},
        onArticleInsert: () => {},
        readOnly: true,
        canComment: false,
        placingComment: false,
        onTogglePlacingComment: () => {},
      }),
    );
    expect(viewerHtml).not.toContain('data-slot="toolbar-comment-pin-button"');
  });

  test('Topbar hides AI Generate button when readOnly is true', () => {
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    };
    try {
      const readOnlyTopbarHtml = renderToStaticMarkup(
        React.createElement(Topbar, {
          zoom: 1,
          language: 'en',
          boardName: 'Shared Board',
          t: messages.en,
          onZoomIn: () => {},
          onZoomOut: () => {},
          onResetView: () => {},
          onUndo: () => {},
          onRedo: () => {},
          onNewBoard: () => {},
          onOpenHome: () => {},
          onBoardNameChange: () => {},
          onLanguageChange: () => {},
          onExport: () => {},
          onExportPng: () => {},
          onImport: () => {},
          onAIGenerateBoard: () => {},
          onOpenBilling: () => {},
          onOpenAssets: () => {},
          onOpenArticles: () => {},
          onShare: () => {},
          canUndo: false,
          canRedo: false,
          readOnly: true,
        }),
      );
      expect(readOnlyTopbarHtml).not.toContain(messages.en.aiGenerateBoard);
    } finally {
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
      }
    }
  });

  test('VersionHistoryDrawer accepts readOnly prop cleanly and blocks restore UI', () => {
    // Closed sheet renders cleanly with readOnly + boardOwnerId + shareToken props
    const html = renderToStaticMarkup(
      React.createElement(VersionHistoryDrawer, {
        open: false,
        apiEndpoint: 'https://app.test/api',
        boardId: 'board_1',
        boardOwnerId: 'org_A',
        shareToken: 'sh_viewer',
        workspaceId: 'default',
        readOnly: true,
        t: messages.en,
        onOpenChange: () => {},
        onRestoreSnapshot: () => {},
      }),
    );
    expect(html).not.toContain(messages.en.restoreVersion);
    expect(html).not.toContain(messages.en.saveCheckpoint);
  });
});
