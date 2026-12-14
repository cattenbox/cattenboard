import { useAppAuth } from '@/lib/appAuth';
import { flushBoard } from '@/features/collaboration';
import { applyMinimalYTextDiff, shouldSeedCollabInitialDraft } from './articleCollabHelpers';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { JSONContent, Editor } from '@tiptap/core';
import { useAppContext } from '@/AppContext';
import type { ArticleDocument } from '@/types';
import { emptyContent, createArticleId, extractEmbeddedBoardIds, makeExcerpt } from './articleContent';
import {
  buildArticleDraftScopeKey,
  clearLocalArticleDraft,
  clearLocallyCreatedArticle,
  isLocallyCreatedArticle,
  readLocalArticleDraft,
  writeLocalArticleDraft,
} from './articleLocalDrafts';
import { articleJsonToMarkdown } from './articleMarkdown';
import { hasUnsavedChanges, isSaveShortcut, resolveSaveStatusLabel } from './articleSaveState';
import { AUTOSAVE_DELAY_MS } from './articleEditorConfig';
import type { ArticleEditorProps } from './types';
import { observeArticleDocument, hydrateArticle, saveBeforeBoardNavigation } from './articleSession';

const ARTICLE_LOAD_TIMEOUT_MS = 10_000;
const WEAK_NETWORK_RETRY_DELAY_MS = 4_000;

function buildPublicArticleUrl(publicShareId: string) {
  return `${window.location.origin}/public/articles/${encodeURIComponent(publicShareId)}`;
}

export function useArticleDocument(
  editor: Editor | null,
  {
    articleId, boardId, boardOwnerId, shareToken, initialDraft, pendingAppendBlocks,
    onConsumedAppendBlocks, onArticleMetaChange, collabHandle, collabReadOnly = false,
    apiEndpoint, authEnabled, onNotify, onOpenBoard, t,
  }: ArticleEditorProps,
  pauseAutosave: boolean,
) {
  const { getToken, isSignedIn, orgId, userId } = useAppAuth();
  const {
    workspaceId: globalWorkspaceId, projectId: globalProjectId, rememberLocalSplitDraft,
  } = useAppContext();
  const isCollabMode = Boolean(collabHandle);
  const seededDraftKeyRef = useRef<string | null>(null);
  const [collabHasUnsyncedEdits, setCollabHasUnsyncedEdits] = useState(() =>
    Boolean(collabHandle?.hasUnsyncedEdits()),
  );
  const getArticleToken = useCallback(
    () => (orgId && orgId !== 'default' ? getToken({ organizationId: orgId, skipCache: true }) : getToken()),
    [getToken, orgId],
  );
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const canSyncRemote = Boolean(endpoint && authEnabled && isSignedIn);
  const [currentArticleId, setCurrentArticleId] = useState(() => articleId || createArticleId());
  const [linkedBoardId, setLinkedBoardId] = useState(boardId);
  const [articleWorkspaceId, setArticleWorkspaceId] = useState(globalWorkspaceId);
  const [articleProjectId, setArticleProjectId] = useState(globalProjectId);
  const draftScopeKey = buildArticleDraftScopeKey({
    userId,
    workspaceId: articleWorkspaceId,
    boardOwnerId,
  });

  // Brand-new locally generated article IDs do not exist on the server yet:
  // allow immediate 0ms typing without waiting on a 404 GET or slow WS handshake.
  const initiallyLocalNew = isLocallyCreatedArticle(articleId || currentArticleId);
  const initialLoadingState = initiallyLocalNew
    ? false
    : isCollabMode
      ? Boolean(collabHandle && !collabHandle.isSynced())
      : Boolean(articleId && (canSyncRemote || Boolean(shareToken)));

  const [title, setTitle] = useState(() => {
    if (collabHandle) return collabHandle.doc.getText('title').toString();
    const cached = !collabReadOnly ? readLocalArticleDraft(draftScopeKey, articleId || currentArticleId) : null;
    if (cached?.dirty) return cached.title;
    return initialDraft?.title ?? '';
  });

  // Sync workspace when global org changes (e.g. user switches or creates organization)
  useEffect(() => {
    setArticleWorkspaceId(globalWorkspaceId);
  }, [globalWorkspaceId]);

  const [articleLoading, setArticleLoading] = useState(initialLoadingState);
  const [saving, setSaving] = useState(false);
  const lastSaveAttempt = useRef({ pending: false, version: 0 });
  const [retryNonce, setRetryNonce] = useState(0);
  const autoRetriedVersionRef = useRef(0);
  const [articleSaveStatus, setArticleSaveStatus] = useState('');
  const [articleChangeVersion, setArticleChangeVersion] = useState(0);
  const [lastSavedArticleVersion, setLastSavedArticleVersion] = useState(0);
  const [publicArticleUrl, setPublicArticleUrl] = useState('');
  const [shareConfirmOpen, setShareConfirmOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const articleChangeVersionRef = useRef(0);
  const lastSavedArticleVersionRef = useRef(0);
  const articleLoadingRef = useRef(initialLoadingState);
  const latestTitleRef = useRef(title);
  latestTitleRef.current = title;

  const persistLocalDraftSnapshot = useCallback(
    (nextTitle: string) => {
      if (isCollabMode || collabReadOnly || !editor || editor.isDestroyed) return;
      if (!nextTitle.trim() && editor.isEmpty) {
        clearLocalArticleDraft(draftScopeKey, currentArticleId);
        return;
      }
      writeLocalArticleDraft({
        articleId: currentArticleId,
        scopeKey: draftScopeKey,
        title: nextTitle,
        content: editor.getJSON(),
        updatedAt: Date.now(),
        dirty: true,
      });
    },
    [collabReadOnly, currentArticleId, draftScopeKey, editor, isCollabMode],
  );

  const markArticleDirty = useCallback(() => {
    if (articleLoadingRef.current) return;

    articleChangeVersionRef.current += 1;
    setArticleChangeVersion(articleChangeVersionRef.current);
    persistLocalDraftSnapshot(latestTitleRef.current);
  }, [persistLocalDraftSnapshot]);

  const markArticleClean = useCallback((version = articleChangeVersionRef.current) => {
    lastSavedArticleVersionRef.current = version;
    setLastSavedArticleVersion(version);
  }, []);

  // Capture once on unmount, including edits made inside the autosave delay.
  const preserveLocalDraft = useEffectEvent(() => {
    if (!isCollabMode && !collabReadOnly && editor && !editor.isDestroyed) {
      if (hasUnsavedChanges(articleChangeVersionRef.current, lastSavedArticleVersionRef.current)) {
        persistLocalDraftSnapshot(title);
      }
    }
    if (authEnabled || !boardId || boardOwnerId || shareToken || isCollabMode) return;
    if (!editor || editor.isDestroyed || (!title && editor.isEmpty && !initialDraft)) return;
    rememberLocalSplitDraft(boardId, currentArticleId, { title, content: editor.getJSON() });
  });
  useLayoutEffect(() => () => preserveLocalDraft(), []);

  const hydrateFromLocalOrInitialDraft = (nextArticleId: string): boolean => {
    if (!editor || editor.isDestroyed) return false;
    const cached = !collabReadOnly ? readLocalArticleDraft(draftScopeKey, nextArticleId) : null;
    if (cached?.dirty) {
      setTitle(cached.title);
      latestTitleRef.current = cached.title;
      hydrateArticle(editor, cached.content);
      articleChangeVersionRef.current += 1;
      setArticleChangeVersion(articleChangeVersionRef.current);
      return true;
    }
    if (initialDraft) {
      const draftKey = `${nextArticleId}:${initialDraft.title}`;
      seededDraftKeyRef.current = draftKey;
      setTitle(initialDraft.title);
      latestTitleRef.current = initialDraft.title;
      hydrateArticle(editor, initialDraft.content);
      if (canSyncRemote && (initialDraft.title.trim() || JSON.stringify(initialDraft.content) !== JSON.stringify(emptyContent))) {
        articleChangeVersionRef.current += 1;
        setArticleChangeVersion(articleChangeVersionRef.current);
        return true;
      }
      markArticleClean();
      return true;
    }
    return false;
  };

  const loadArticle = async (nextArticleId: string, signal: AbortSignal) => {
    if ((!canSyncRemote && !shareToken) || !endpoint || !editor) {
      articleLoadingRef.current = false;
      setArticleLoading(false);
      return;
    }

    // Skip blocking remote GET when this article ID was freshly created locally on this client.
    if (isLocallyCreatedArticle(nextArticleId) && !shareToken) {
      articleLoadingRef.current = true;
      setCurrentArticleId(nextArticleId);
      setLinkedBoardId(boardId);
      setArticleWorkspaceId(globalWorkspaceId);
      setArticleProjectId(globalProjectId);
      setPublicArticleUrl('');
      setArticleSaveStatus('');
      if (!hydrateFromLocalOrInitialDraft(nextArticleId)) {
        setTitle('');
        latestTitleRef.current = '';
        hydrateArticle(editor, emptyContent);
        markArticleClean();
      }
      articleLoadingRef.current = false;
      setArticleLoading(false);
      return;
    }

    setArticleLoading(true);
    setLinkedBoardId(boardId);
    setArticleSaveStatus('');
    articleLoadingRef.current = true;

    const timeoutController = new AbortController();
    const onOuterAbort = () => timeoutController.abort();
    signal.addEventListener('abort', onOuterAbort, { once: true });
    const timeoutId = window.setTimeout(() => timeoutController.abort(), ARTICLE_LOAD_TIMEOUT_MS);

    try {
      const token = isSignedIn ? await getArticleToken() : null;
      const params = new URLSearchParams();
      if (boardId) params.set('boardId', boardId);
      if (boardOwnerId) params.set('owner', boardOwnerId);
      if (shareToken) params.set('share', shareToken);
      const query = params.toString() ? `?${params.toString()}` : '';
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (shareToken) headers['X-Share-Token'] = shareToken;
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(nextArticleId)}${query}`, {
        headers,
        signal: timeoutController.signal,
      });
      if (signal.aborted || editor.isDestroyed) return;
      if (response.status === 404) {
        setCurrentArticleId(nextArticleId);
        setArticleWorkspaceId(globalWorkspaceId);
        setArticleProjectId(globalProjectId);
        setPublicArticleUrl('');
        if (!hydrateFromLocalOrInitialDraft(nextArticleId)) {
          setTitle('');
          latestTitleRef.current = '';
          hydrateArticle(editor, emptyContent);
          markArticleClean();
        }
        return;
      }
      if (!response.ok) throw new Error('Failed to load article');

      const data = (await response.json()) as { article?: ArticleDocument };
      if (signal.aborted || editor.isDestroyed) return;
      if (!data.article) throw new Error('Missing article');

      const nextScope = buildArticleDraftScopeKey({
        userId,
        workspaceId: data.article.workspaceId || 'default',
        boardOwnerId,
      });
      const cached = !collabReadOnly
        ? readLocalArticleDraft(nextScope, data.article.articleId) ??
          readLocalArticleDraft(draftScopeKey, data.article.articleId)
        : null;
      const remoteUpdatedMs = data.article.updatedAt ? Date.parse(data.article.updatedAt) : 0;
      const shouldRecoverLocalDraft =
        Boolean(cached?.dirty) &&
        (!Number.isFinite(remoteUpdatedMs) || cached!.updatedAt > remoteUpdatedMs);

      clearLocallyCreatedArticle(data.article.articleId);
      setCurrentArticleId(data.article.articleId);
      setLinkedBoardId(boardId || data.article.boardId || undefined);
      setArticleWorkspaceId(data.article.workspaceId || 'default');
      setArticleProjectId(data.article.projectId || 'default');
      setPublicArticleUrl(data.article.publicShareId ? buildPublicArticleUrl(data.article.publicShareId) : '');

      if (shouldRecoverLocalDraft && cached) {
        setTitle(cached.title);
        latestTitleRef.current = cached.title;
        hydrateArticle(editor, cached.content);
        articleChangeVersionRef.current += 1;
        setArticleChangeVersion(articleChangeVersionRef.current);
      } else {
        setTitle(data.article.title);
        latestTitleRef.current = data.article.title;
        hydrateArticle(editor, data.article.content as JSONContent);
        clearLocalArticleDraft(nextScope, data.article.articleId);
        markArticleClean();
      }
    } catch {
      if (signal.aborted || editor.isDestroyed) return;
      setCurrentArticleId(nextArticleId);
      setPublicArticleUrl('');
      if (!hydrateFromLocalOrInitialDraft(nextArticleId)) {
        setTitle('');
        latestTitleRef.current = '';
        hydrateArticle(editor, emptyContent);
        markArticleClean();
      }
      onNotify?.(t.articleLoadFailed, 'error');
    } finally {
      window.clearTimeout(timeoutId);
      signal.removeEventListener('abort', onOuterAbort);
      if (!signal.aborted) {
        articleLoadingRef.current = false;
        setArticleLoading(false);
      }
    }
  };

  const saveArticle = useCallback(async (mode: 'manual' | 'auto' | 'share' = 'manual') => {
    // In real-time collaboration mode, Y.Doc over WS is authoritative — NEVER call legacy REST PUT /articles/:id!
    if (isCollabMode && collabHandle) {
      if (collabReadOnly) {
        return false;
      }
      if (endpoint && boardId) {
        const safeCallerWorkspaceId =
          isSignedIn && orgId ? orgId : articleWorkspaceId === 'default' ? 'default' : undefined;
        try {
          await flushBoard(
            { apiEndpoint: endpoint, getToken: getArticleToken },
            boardId,
            {
              workspaceId: safeCallerWorkspaceId,
              boardOwnerId,
              shareToken,
            },
          );
        } catch (error) {
          const status =
            error && typeof error === 'object' && 'status' in error
              ? (error as { status?: number }).status
              : undefined;
          if (status !== 404) {
            setArticleSaveStatus(t.articleSaveFailed);
            onNotify?.(t.articleSaveFailed, 'error');
            return false;
          }
        }
      }
      clearLocallyCreatedArticle(currentArticleId);
      markArticleClean();
      if (editor) {
        onArticleMetaChange?.({
          articleId: currentArticleId,
          title: title.trim() || t.untitledArticle,
          excerpt: makeExcerpt(editor.getText()),
        });
      }
      if (mode === 'manual') {
        setArticleSaveStatus(t.saved);
        onNotify?.(t.saved, 'success');
      }
      return true;
    }

    if (!canSyncRemote || !endpoint || !editor) {
      if (mode === 'auto') {
        if (editor) {
          markArticleClean();
          onArticleMetaChange?.({
            articleId: currentArticleId,
            title: title.trim() || t.untitledArticle,
            excerpt: makeExcerpt(editor.getText()),
          });
        }
        return false;
      }
      onNotify?.(authEnabled ? t.authSetupRequired : t.noDatabase, 'error');
      return false;
    }

    if (lastSaveAttempt.current.pending) return false;
    const saveVersion = articleChangeVersionRef.current;
    lastSaveAttempt.current = { pending: true, version: saveVersion };
    setSaving(true);
    setArticleSaveStatus(mode === 'auto' ? t.autosaving : t.saving);
    try {
      const token = isSignedIn ? await getArticleToken() : null;
      const content = editor.getJSON();
      const embeddedBoardIds = extractEmbeddedBoardIds(content);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (shareToken) headers['X-Share-Token'] = shareToken;
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(currentArticleId)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          ...(boardId ? { boardId } : {}),
          ...(boardOwnerId ? { boardOwnerId } : {}),
          ...(shareToken ? { shareToken } : {}),
          article: {
            title: title.trim() || t.untitledArticle,
            excerpt: makeExcerpt(editor.getText()),
            content,
            html: editor.getHTML(),
            boardId: linkedBoardId ?? embeddedBoardIds[0],
            workspaceId: articleWorkspaceId,
            projectId: articleProjectId,
          },
        }),
      });
      if (!response.ok) throw new Error('Failed to save article');
      clearLocallyCreatedArticle(currentArticleId);
      markArticleClean(saveVersion);
      if (articleChangeVersionRef.current === saveVersion) {
        clearLocalArticleDraft(draftScopeKey, currentArticleId);
        setArticleSaveStatus(mode === 'auto' ? t.autosaved : t.saved);
      }
      onArticleMetaChange?.({
        articleId: currentArticleId,
        title: title.trim() || t.untitledArticle,
        excerpt: makeExcerpt(editor.getText()),
      });
      if (mode === 'manual') onNotify?.(t.saved, 'success');
      return true;
    } catch {
      persistLocalDraftSnapshot(title);
      setArticleSaveStatus(t.articleSaveFailed);
      onNotify?.(t.articleSaveFailed, 'error');
      // Schedule a single gentle weak-network retry for this version if we haven't already.
      if (autoRetriedVersionRef.current < saveVersion) {
        autoRetriedVersionRef.current = saveVersion;
        window.setTimeout(() => {
          lastSaveAttempt.current.version = lastSavedArticleVersionRef.current;
          setRetryNonce((n) => n + 1);
        }, WEAK_NETWORK_RETRY_DELAY_MS);
      }
      return false;
    } finally {
      lastSaveAttempt.current.pending = false;
      setSaving(false);
    }
  }, [
    articleProjectId,
    articleWorkspaceId,
    authEnabled,
    boardId,
    boardOwnerId,
    canSyncRemote,
    collabHandle,
    collabReadOnly,
    currentArticleId,
    draftScopeKey,
    editor,
    endpoint,
    getArticleToken,
    isCollabMode,
    isSignedIn,
    orgId,
    linkedBoardId,
    onArticleMetaChange,
    onNotify,
    persistLocalDraftSnapshot,
    shareToken,
    t.articleSaveFailed,
    t.authSetupRequired,
    t.autosaved,
    t.autosaving,
    t.noDatabase,
    t.saved,
    t.saving,
    t.untitledArticle,
    title,
  ]);

  const copyPublicArticleUrl = useCallback(async (url: string) => {
    if (!url) return false;
    if (!navigator.clipboard) return false;

    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      return false;
    }
  }, []);

  const copyArticleMarkdown = useCallback(async () => {
    if (!editor || !navigator.clipboard) {
      onNotify?.(t.markdownCopyFailed, 'error');
      return;
    }

    try {
      await navigator.clipboard.writeText(articleJsonToMarkdown(editor.getJSON()));
      onNotify?.(t.markdownCopied, 'success');
    } catch {
      onNotify?.(t.markdownCopyFailed, 'error');
    }
  }, [editor, onNotify, t.markdownCopied, t.markdownCopyFailed]);

  const shareArticle = useCallback(async () => {
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase, 'error');
      return;
    }

    setSharing(true);
    setArticleSaveStatus(t.sharingArticle);
    try {
      const saved = await saveArticle('share');
      if (!saved) return;

      const token = await getArticleToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (shareToken) headers['X-Share-Token'] = shareToken;
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(currentArticleId)}/share`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          workspaceId: articleWorkspaceId,
          projectId: articleProjectId,
          ...(boardId ? { boardId } : {}),
          ...(boardOwnerId ? { boardOwnerId } : {}),
          ...(shareToken ? { shareToken } : {}),
        }),
      });
      if (!response.ok) throw new Error('Failed to share article');

      const data = (await response.json()) as { publicShareId?: string; publicPath?: string };
      if (!data.publicShareId) throw new Error('Missing public share id');

      const nextUrl = data.publicPath ? `${window.location.origin}${data.publicPath}` : buildPublicArticleUrl(data.publicShareId);
      setPublicArticleUrl(nextUrl);
      setArticleSaveStatus(t.articleShared);
      setShareConfirmOpen(false);

      const copied = await copyPublicArticleUrl(nextUrl);
      onNotify?.(copied ? t.linkCopied : t.articleShared, 'success');
    } catch {
      setArticleSaveStatus(t.articleShareFailed);
      onNotify?.(t.articleShareFailed, 'error');
    } finally {
      setSharing(false);
    }
  }, [
    articleProjectId,
    articleWorkspaceId,
    boardId,
    boardOwnerId,
    copyPublicArticleUrl,
    currentArticleId,
    editor,
    endpoint,
    getArticleToken,
    onNotify,
    saveArticle,
    shareToken,
    t.articleShareFailed,
    t.articleShared,
    t.linkCopied,
    t.noDatabase,
    t.sharingArticle,
  ]);

  useEffect(() => {
    articleLoadingRef.current = articleLoading;
  }, [articleLoading]);

  useEffect(() => {
    if (!collabHandle) {
      setCollabHasUnsyncedEdits(false);
      return undefined;
    }
    const localNew = isLocallyCreatedArticle(collabHandle.articleId);
    const loading = localNew ? false : !collabHandle.isSynced();
    articleLoadingRef.current = loading;
    setArticleLoading(loading);
    return observeArticleDocument(collabHandle, {
      title: (next) => {
        latestTitleRef.current = next;
        setTitle(next);
      },
      pending: (unsaved) => {
        setCollabHasUnsyncedEdits(unsaved);
        if (!unsaved) {
          clearLocallyCreatedArticle(collabHandle.articleId);
          markArticleClean();
        }
      },
      ready: () => {
        articleLoadingRef.current = false;
        setArticleLoading(false);
        if (!collabHandle.hasUnsyncedEdits()) {
          markArticleClean();
        }
      },
    });
  }, [collabHandle, markArticleClean]);

  useEffect(() => {
    if (isCollabMode) {
      if (articleId) setCurrentArticleId(articleId);
      return;
    }
    if (articleId && (canSyncRemote || Boolean(shareToken)) && editor) {
      const request = new AbortController();
      void loadArticle(articleId, request.signal);
      return () => request.abort();
    } else if (editor) {
      articleLoadingRef.current = true;
      setArticleLoading(false);
      setArticleSaveStatus('');
      const targetId = articleId || currentArticleId;
      if (articleId) setCurrentArticleId(articleId);
      setPublicArticleUrl('');
      const cached = !collabReadOnly ? readLocalArticleDraft(draftScopeKey, targetId) : null;
      if (cached?.dirty) {
        setTitle(cached.title);
        latestTitleRef.current = cached.title;
        hydrateArticle(editor, cached.content);
        articleChangeVersionRef.current += 1;
        setArticleChangeVersion(articleChangeVersionRef.current);
      } else if (initialDraft) {
        const draftKey = `${targetId}:${initialDraft.title}`;
        seededDraftKeyRef.current = draftKey;
        setTitle(initialDraft.title);
        latestTitleRef.current = initialDraft.title;
        hydrateArticle(editor, initialDraft.content);
        articleChangeVersionRef.current += 1;
        setArticleChangeVersion(articleChangeVersionRef.current);
        markArticleClean();
      } else {
        setTitle('');
        latestTitleRef.current = '';
        hydrateArticle(editor, emptyContent);
        markArticleClean();
      }
      articleLoadingRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [articleId, boardId, boardOwnerId, canSyncRemote, editor, isCollabMode, shareToken]);

  const dirty = isCollabMode
    ? collabHasUnsyncedEdits &&
      (articleChangeVersion > 0 || title.trim().length > 0 || Boolean(editor && !editor.isEmpty))
    : hasUnsavedChanges(articleChangeVersion, lastSavedArticleVersion);
  const saveStatusLabel = resolveSaveStatusLabel({
    dirty,
    saving,
    status: articleSaveStatus,
    unsavedLabel: t.unsavedChanges,
    failedLabel: t.articleSaveFailed,
  });
  const saveShortcutRef = useRef<() => void>(() => undefined);
  saveShortcutRef.current = () => {
    if (articleLoading || saving || sharing) return;
    void saveArticle('manual');
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      // Stop the browser's "Save page as" dialog even while a save is running.
      event.preventDefault();
      saveShortcutRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Automatically flush unsaved edits when a mobile device recovers connectivity.
  useEffect(() => {
    if (isCollabMode || !canSyncRemote) return undefined;
    const handleOnline = () => {
      if (!hasUnsavedChanges(articleChangeVersionRef.current, lastSavedArticleVersionRef.current)) return;
      lastSaveAttempt.current.version = lastSavedArticleVersionRef.current;
      setRetryNonce((n) => n + 1);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [canSyncRemote, isCollabMode]);

  useEffect(() => {
    if (!dirty && !saving) return undefined;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty, saving]);

  useEffect(() => {
    if (isCollabMode) return undefined;
    if (!editor || articleLoading || pauseAutosave || collabReadOnly || saving) return undefined;
    // Reschedule edits made during a save, without retrying a failed version indefinitely.
    if (articleChangeVersion <= Math.max(lastSavedArticleVersionRef.current, lastSaveAttempt.current.version)) return;

    const timer = window.setTimeout(() => {
      void saveArticle('auto');
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [articleChangeVersion, articleLoading, collabReadOnly, editor, isCollabMode, pauseAutosave, retryNonce, saveArticle, saving]);

  useEffect(() => {
    if (!editor || articleLoading || !initialDraft || collabReadOnly) return;
    const draftKey = `${currentArticleId}:${initialDraft.title}`;
    if (isCollabMode && collabHandle) {
      const yTitle = collabHandle.doc.getText('title');
      if (
        shouldSeedCollabInitialDraft({
          hasInitialDraft: true,
          readOnly: collabReadOnly,
          articleLoading,
          alreadySeededKey: seededDraftKeyRef.current,
          draftKey,
          yTitleLength: yTitle.length,
          editorIsEmpty: editor.isEmpty,
        })
      ) {
        seededDraftKeyRef.current = draftKey;
        applyMinimalYTextDiff(yTitle, initialDraft.title);
        setTitle(initialDraft.title);
        latestTitleRef.current = initialDraft.title;
        editor.commands.setContent(initialDraft.content);
        markArticleClean();
      }
      return;
    }
    if (seededDraftKeyRef.current === draftKey) return;
    if (!title && editor.isEmpty) {
      seededDraftKeyRef.current = draftKey;
      setTitle(initialDraft.title);
      latestTitleRef.current = initialDraft.title;
      editor.commands.setContent(initialDraft.content);
      if (initialDraft.title.trim() || !editor.isEmpty) {
        markArticleDirty();
      }
    }
  }, [
    articleLoading,
    collabHandle,
    collabReadOnly,
    currentArticleId,
    editor,
    initialDraft,
    isCollabMode,
    markArticleClean,
    markArticleDirty,
    title,
  ]);

  useEffect(() => {
    if (!editor || articleLoading || collabReadOnly || !pendingAppendBlocks) return;
    if (pendingAppendBlocks.blocks.length > 0) {
      if (editor.isEmpty) {
        editor.commands.setContent({ type: 'doc', content: pendingAppendBlocks.blocks });
      } else {
        editor.commands.insertContentAt(editor.state.doc.content.size, pendingAppendBlocks.blocks);
      }
      markArticleDirty();
    }
    onConsumedAppendBlocks?.(pendingAppendBlocks.id);
  }, [articleLoading, collabReadOnly, editor, markArticleDirty, onConsumedAppendBlocks, pendingAppendBlocks]);

  const boardNavigationDisabled = articleLoading || saving || sharing || pauseAutosave;
  const openBoard = async (id: string) => {
    if (boardNavigationDisabled || !editor || editor.isDestroyed) return;
    // Split editors use Yjs or preserve their local draft on unmount.
    if (!isCollabMode && canSyncRemote && !collabReadOnly) {
      const ready = await saveBeforeBoardNavigation(
        () => hasUnsavedChanges(articleChangeVersionRef.current, lastSavedArticleVersionRef.current),
        () => saveArticle('auto'),
      );
      if (!ready || editor.isDestroyed) return;
    }
    onOpenBoard(id);
  };

  const updateTitle = (nextTitle: string) => {
    if (collabReadOnly) return;
    latestTitleRef.current = nextTitle;
    setTitle(nextTitle);
    if (collabHandle) applyMinimalYTextDiff(collabHandle.doc.getText('title'), nextTitle);
    markArticleDirty();
  };

  return {
    title, updateTitle, linkedBoardId, openBoard, boardNavigationDisabled,
    markArticleDirty, articleChangeVersion, currentArticleId, articleWorkspaceId,
    articleProjectId, orgId, canSyncRemote, articleLoading, saving, saveArticle, saveStatusLabel,
    dirty, articleSaveFailed: articleSaveStatus === t.articleSaveFailed,
    sharing, shareConfirmOpen, setShareConfirmOpen, shareArticle, publicArticleUrl,
    copyPublicArticleUrl, copyArticleMarkdown,
  };
}
