import { useRef, useState, type ChangeEvent } from 'react';
import type { RouterContext } from '@/routeTree';
import type { BoardShape, Point } from '@/types';
import { showToast as notify } from '@/lib/notifications';
import { useAppAuth } from '@/lib/appAuth';
import { createArticleId, makeExcerpt, textToArticleBlocks } from '@/features/articles/articleContent';
import { boardFileClient } from './boardFileClient';
import { createId as createShapeId } from './canvasGeometry';
import type { ActiveRichMediaShape } from './components/RichShapeMediaModal';
import { enforceFrameStackingOrder } from './frames';
import { looksLikeMermaid, parseMermaidToShapes } from './mermaidImport';
import { buildPdfPageShapes, createStickyFromPdfExcerpt, extractPdfPagesFromBytes } from './pdfExtractor';
import type { BoardArticles } from './useBoardArticles';
import { useBoardImages } from './useBoardImages';
import type { BoardSession } from './useBoardSession';

const STANDALONE_URL_RE = /^https?:\/\/[^\s<>"]+$/i;

function isVideoEmbedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.includes('youtube.com') ||
      parsed.hostname === 'youtu.be' ||
      parsed.hostname.includes('loom.com') ||
      /\.(mp4|webm|mov)(\?|$)/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function useBoardMedia(
  session: BoardSession,
  articles: BoardArticles,
  { apiEndpoint, authEnabled, t }: RouterContext,
) {
  const { userId, isSignedIn } = useAppAuth();
  const { editor, callerWorkspaceId, currentBoardIdRef, activeBoardOwnerId, activeShareToken, getActiveWorkspaceToken } = session;
  const { signal } = session.persistence;
  const { boardId, setActiveTool, setSelectedIds, markBoardDirty } = editor;
  const { getShapes, commitShapes, rewriteHistory, replaceCurrentShapes } = editor.history;
  const { getVisibleBoardCenter, insertArticleReference, openArticle } = articles;
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const [activeRichMedia, setActiveRichMedia] = useState<ActiveRichMediaShape>(null);
  const imageOwnerId =
    activeBoardOwnerId ??
    (callerWorkspaceId !== 'default' ? callerWorkspaceId : userId ?? 'anonymous');
  const { insertImageFiles, insertImageFromSource } = useBoardImages({
    ownerId: imageOwnerId,
    signal,
    enabled: session.boardRouteActive && authEnabled && Boolean(apiEndpoint) && Boolean(isSignedIn) && Boolean(userId),
    boardId,
    getBoardId: () => currentBoardIdRef.current,
    getShapes,
    getViewCenter: getVisibleBoardCenter,
    t,
    canUpload: authEnabled && Boolean(apiEndpoint) && Boolean(isSignedIn) && Boolean(userId),
    notify,
    select: setSelectedIds,
    finishTool: () => setActiveTool('select'),
    commit: commitShapes,
    rewrite: rewriteHistory,
    markDirty: markBoardDirty,
    upload: async (dataUrl) =>
      boardFileClient.upload({
        endpoint: apiEndpoint.replace(/\/$/, ''),
        dataUrl,
        workspaceId: callerWorkspaceId,
        ownerId: imageOwnerId,
        boardId,
        boardOwnerId: activeBoardOwnerId,
        shareToken: activeShareToken,
        getToken: getActiveWorkspaceToken,
      }),
  });

  const handlePasteSpecialText = (rawText: string, at: Point): boolean => {
    const trimmed = rawText.trim();
    if (!trimmed) return false;

    if (looksLikeMermaid(trimmed)) {
      const parsed = parseMermaidToShapes(trimmed, at);
      if (parsed && parsed.shapes.length > 0) {
        commitShapes(enforceFrameStackingOrder([...getShapes(), ...parsed.shapes]));
        setSelectedIds(parsed.shapes.filter((s) => s.type !== 'connector').map((s) => s.id));
        notify(t.mermaidPasted, 'success');
        return true;
      }
    }

    if (STANDALONE_URL_RE.test(trimmed)) {
      if (isVideoEmbedUrl(trimmed)) {
        const id = createShapeId('video');
        const videoShape: BoardShape = {
          id,
          type: 'video',
          x: at.x - 160,
          y: at.y - 100,
          width: 320,
          height: 200,
          src: trimmed,
          name: new URL(trimmed).hostname.replace(/^www\./, ''),
          opacity: 1,
        };
        commitShapes([...getShapes(), videoShape]);
        setSelectedIds([id]);
        return true;
      }

      const bookmarkId = createShapeId('bookmark');
      let host = trimmed;
      try {
        host = new URL(trimmed).hostname.replace(/^www\./, '');
      } catch {
        // keep raw
      }
      const canUnfurl = Boolean(apiEndpoint && isSignedIn);
      const initialBookmark: BoardShape = {
        id: bookmarkId,
        type: 'bookmark',
        x: at.x - 160,
        y: at.y - 68,
        width: 320,
        height: 136,
        url: trimmed,
        title: host,
        description: canUnfurl ? t.bookmarkLoading : trimmed,
        siteName: host,
        loading: canUnfurl,
      };
      commitShapes([...getShapes(), initialBookmark]);
      setSelectedIds([bookmarkId]);

      if (canUnfurl && apiEndpoint) {
        void (async () => {
          try {
            const token = await getActiveWorkspaceToken();
            const res = await fetch(`${apiEndpoint.replace(/\/$/, '')}/links/unfurl`, {
              signal,
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({ url: trimmed }),
            });
            if (!res.ok) throw new Error('unfurl failed');
            const meta = (await res.json()) as {
              title?: string;
              description?: string;
              siteName?: string;
              faviconUrl?: string;
              imageUrl?: string;
            };
            if (signal.aborted) return;
            replaceCurrentShapes(
              getShapes().map((s) =>
                s.id === bookmarkId && s.type === 'bookmark'
                  ? {
                      ...s,
                      title: meta.title?.trim() || s.title,
                      description: meta.description?.trim() || trimmed,
                      siteName: meta.siteName?.trim() || s.siteName,
                      faviconUrl: meta.faviconUrl,
                      imageUrl: meta.imageUrl,
                      loading: false,
                    }
                  : s,
              ),
            );
            markBoardDirty();
          } catch {
            if (signal.aborted) return;
            replaceCurrentShapes(
              getShapes().map((s) =>
                s.id === bookmarkId && s.type === 'bookmark'
                  ? { ...s, description: trimmed, loading: false }
                  : s,
              ),
            );
          }
        })();
      }
      return true;
    }

    return false;
  };

  const handleInsertPdfFiles = async (files: File[], at: Point) => {
    const file = files[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const extracted = await extractPdfPagesFromBytes(new Uint8Array(buffer), file.name, 8);
      const pages = extracted.pages.length > 0 ? extracted.pages : [{ pageNumber: 1, excerptText: file.name }];
      const pdfCards = buildPdfPageShapes(pages, file.name, at, undefined, extracted.totalPages || pages.length);
      if (signal.aborted || pdfCards.length === 0) return;
      commitShapes(enforceFrameStackingOrder([...getShapes(), ...pdfCards]));
      setSelectedIds(pdfCards.map((c) => c.id));
    } catch {
      if (!signal.aborted) notify(t.importFailed, 'error');
    }
  };

  const handlePdfInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    if (files.length > 0) {
      void handleInsertPdfFiles(files, getVisibleBoardCenter());
    }
    event.target.value = '';
  };

  const handleInsertVideoFiles = (files: File[], at: Point) => {
    const file = files[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      notify(t.fileTooLarge, 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (signal.aborted) return;
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:video/')) return;
      const id = createShapeId('video');
      commitShapes([
        ...getShapes(),
        {
          id,
          type: 'video',
          x: at.x - 160,
          y: at.y - 100,
          width: 320,
          height: 200,
          src: dataUrl,
          name: file.name,
          opacity: 1,
        },
      ]);
      setSelectedIds([id]);
    };
    reader.readAsDataURL(file);
  };

  const handleExtractPdfSticky = (pdfShape: Extract<BoardShape, { type: 'pdfPage' }>, customExcerpt?: string) => {
    const sticky = createStickyFromPdfExcerpt(pdfShape, customExcerpt);
    const link: BoardShape = {
      id: createShapeId('connector'),
      type: 'connector',
      points: [pdfShape.x + pdfShape.width, pdfShape.y + 60, sticky.x, sticky.y + 60],
      stroke: '#d97706',
      strokeWidth: 2,
      routing: 'curve',
      arrowHead: 'end',
      startBindingId: pdfShape.id,
      endBindingId: sticky.id,
    };
    commitShapes([...getShapes(), sticky, link]);
    setSelectedIds([sticky.id]);
  };

  const handleConvertBookmarkToArticle = async (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => {
    let markdown = `Source: [${bookmark.title || bookmark.url}](${bookmark.url})\n\n${bookmark.description || ''}`;
    let pageTitle = bookmark.title || bookmark.url;
    if (apiEndpoint && isSignedIn) {
      try {
        const token = await getActiveWorkspaceToken();
        const res = await fetch(`${apiEndpoint.replace(/\/$/, '')}/links/unfurl`, {
          signal,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ url: bookmark.url, extractArticle: true }),
        });
        if (res.ok) {
          const data = (await res.json()) as { title?: string; readableMarkdown?: string };
          if (data.title?.trim()) pageTitle = data.title.trim();
          if (data.readableMarkdown?.trim()) {
            markdown = `Source: [${pageTitle}](${bookmark.url})\n\n${data.readableMarkdown.trim()}`;
          }
        }
      } catch {
        // Fallback to existing bookmark summary
      }
    }
    if (signal.aborted) return;
    const newArtId = createArticleId();
    openArticle(newArtId, {
      title: pageTitle,
      content: { type: 'doc', content: textToArticleBlocks(markdown) },
    });
    insertArticleReference(
      {
        articleId: newArtId,
        title: pageTitle,
        excerpt: makeExcerpt(markdown),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { x: bookmark.x + bookmark.width + 200, y: bookmark.y + 70 },
    );
    notify(t.bookmarkConverted, 'success');
  };

  return {
    pdfInputRef, handlePdfInputChange, activeRichMedia, setActiveRichMedia,
    insertImageFiles, insertImageFromSource, handleExtractPdfSticky,
    context: {
      onInsertImageFiles: insertImageFiles,
      onImportPdfClick: () => pdfInputRef.current?.click(),
      onInsertPdfFiles: handleInsertPdfFiles,
      onInsertVideoFiles: handleInsertVideoFiles,
      onPasteSpecialText: handlePasteSpecialText,
      onOpenBookmark: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => {
        window.open(bookmark.url, '_blank', 'noopener,noreferrer');
      },
      onOpenVideo: setActiveRichMedia,
      onOpenPdfPage: setActiveRichMedia,
      onExtractPdfSticky: handleExtractPdfSticky,
      onConvertBookmarkToArticle: handleConvertBookmarkToArticle,
    },
  };
}
