import { useCallback, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import { ARTICLE_REFERENCE_WIDTH, getArticleReferenceLayout } from '@/articleLayout';
import { findFreeCanvasSpot } from '@/diagramGeneration';
import { createArticleId, textToArticleBlocks } from '@/features/articles/articleContent';
import type { Messages } from '@/i18n';
import { showToast as notify } from '@/lib/notifications';
import type { ArticleSummary, BoardShape, Point } from '@/types';
import { articleBlocksToBoardShapes, shapesToArticleBlocks } from './articleCanvasBridge';
import { enforceFrameStackingOrder } from './frames';
import type { BoardSession } from './useBoardSession';

type ArticleDraft = { title: string; content: JSONContent };

export function useBoardArticles(session: BoardSession, t: Messages) {
  const { editor, activeShareToken, activeBoardOwnerId } = session;
  const { signal } = session.persistence;
  const { setSelectedId, setSelectedIds, setActiveTool, markBoardDirty } = editor;
  const { shapes, boardName, selectedShapes, position, scale } = editor.context;
  const { getShapes, commitShapes, replaceCurrentShapes } = editor.history;
  const [splitArticleId, setSplitArticleId] = useState<string | null>(null);
  const [splitPaneWidth, setSplitPaneWidth] = useState(480);
  const [splitInitialDraft, setSplitInitialDraft] = useState<ArticleDraft | null>(null);
  const [splitPendingAppend, setSplitPendingAppend] = useState<{ id: string; blocks: JSONContent[] } | null>(null);

  // Keep no-login drafts with their board for this tab's lifetime. Cloud and
  // shared articles always come from the server or the collaboration room.
  const localDrafts = useRef(new Map<string, Map<string, ArticleDraft>>());
  const rememberLocalSplitDraft = useCallback((boardId: string, id: string, draft: ArticleDraft) => {
    const drafts = localDrafts.current.get(boardId) ?? new Map<string, ArticleDraft>();
    drafts.set(id, draft);
    localDrafts.current.set(boardId, drafts);
  }, []);

  function currentLocalDrafts() {
    if (activeShareToken || activeBoardOwnerId) return undefined;
    return localDrafts.current.get(editor.boardId);
  }

  function openArticle(id: string | null, draft?: ArticleDraft) {
    setSplitPendingAppend(null);
    setSplitInitialDraft(draft ?? (id ? currentLocalDrafts()?.get(id) : null) ?? null);
    setSplitArticleId(id);
  }

  const getVisibleBoardCenter = useCallback((): Point => {
    const rightInset = splitArticleId ? splitPaneWidth + 24 : 0;
    const usableW = Math.max(320, window.innerWidth - rightInset);
    return {
      x: (usableW / 2 - position.x) / scale,
      y: (window.innerHeight / 2 - position.y) / scale,
    };
  }, [position.x, position.y, scale, splitArticleId, splitPaneWidth]);

  const insertArticleReference = (article: ArticleSummary, at?: Point) => {
    if (signal.aborted) return;
    const width = ARTICLE_REFERENCE_WIDTH;
    const height = getArticleReferenceLayout({
      title: article.title,
      width,
    }).height;
    const center = at ?? getVisibleBoardCenter();
    const id = `article-${Math.random().toString(36).slice(2, 9)}`;

    commitShapes([
      ...getShapes(),
      {
        id,
        type: 'article',
        x: center.x - width / 2,
        y: center.y - height / 2,
        width,
        height,
        articleId: article.articleId,
        title: article.title,
        excerpt: article.excerpt,
      },
    ]);
    setSelectedId(id);
    setActiveTool('select');
  };

  const handleToggleSplitArticle = () => {
    if (splitArticleId) {
      openArticle(null);
      return;
    }
    const existingArticleShape = shapes.find((s): s is Extract<BoardShape, { type: 'article' }> => s.type === 'article');
    const localId = currentLocalDrafts()?.keys().next().value;
    openArticle(existingArticleShape?.articleId ?? localId ?? createArticleId());
  };

  const handleSendSelectionToArticle = () => {
    if (selectedShapes.length === 0) return;
    const blocks = shapesToArticleBlocks(selectedShapes, shapes);
    if (blocks.length === 0) return;

    let targetArticleId = splitArticleId;
    if (!targetArticleId) {
      const existingRef = shapes.find((s): s is Extract<BoardShape, { type: 'article' }> => s.type === 'article');
      targetArticleId = existingRef?.articleId ?? createArticleId();
      openArticle(targetArticleId);
      if (!existingRef) {
        insertArticleReference({
          articleId: targetArticleId,
          title: boardName.trim() || t.untitledArticle,
          excerpt: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    }
    setSplitPendingAppend({ id: `append-${Date.now()}`, blocks });
    notify(t.sentToArticle, 'success');
  };

  const handleSendArticleSelectionToCanvas = (blocks: JSONContent[], plainText: string) => {
    const effectiveBlocks: JSONContent[] = blocks.length > 0 ? blocks : textToArticleBlocks(plainText);
    const center = getVisibleBoardCenter();
    const spot = findFreeCanvasSpot(shapes, center, { width: 520, height: 320 });
    const created = articleBlocksToBoardShapes(effectiveBlocks, spot);
    if (created.length === 0) return;
    commitShapes(enforceFrameStackingOrder([...shapes, ...created]));
    setSelectedIds(created.filter((s) => s.type !== 'connector').map((s) => s.id));
    notify(t.sentToCanvas, 'success');
  };

  const handleSyncArticleMetaToBoard = useCallback(
    (meta: { articleId: string; title: string; excerpt: string }) => {
      if (signal.aborted) return;
      const current = getShapes();
      let changed = false;
      const updated = current.map((shape) => {
        if (shape.type === 'article' && shape.articleId === meta.articleId) {
          if (shape.title !== meta.title || shape.excerpt !== meta.excerpt) {
            changed = true;
            return { ...shape, title: meta.title, excerpt: meta.excerpt };
          }
        }
        return shape;
      });
      if (changed) {
        replaceCurrentShapes(updated);
        markBoardDirty();
      }
    },
    [getShapes, markBoardDirty, replaceCurrentShapes, signal],
  );

  return {
    getVisibleBoardCenter, insertArticleReference, openArticle,
    context: {
      splitArticleId, splitPaneWidth, splitInitialDraft, splitPendingAppend,
      rememberLocalSplitDraft,
      onSelectSplitArticle: openArticle,
      onToggleSplitArticle: handleToggleSplitArticle,
      onCloseSplitArticle: () => openArticle(null),
      onSplitPaneWidthChange: setSplitPaneWidth,
      onConsumedSplitAppend: (id: string) =>
        setSplitPendingAppend((curr) => (curr?.id === id ? null : curr)),
      onSendSelectionToArticle: handleSendSelectionToArticle,
      onSendArticleSelectionToCanvas: handleSendArticleSelectionToCanvas,
      onSyncArticleMetaToBoard: handleSyncArticleMetaToBoard,
    },
  };
}

export type BoardArticles = ReturnType<typeof useBoardArticles>;
