import type { JSONContent } from '@tiptap/core';

const NEW_ARTICLES_SESSION_KEY = 'cattenbox:new-articles:v1';
const DRAFT_INDEX_STORAGE_KEY = 'cattenbox:article-draft-index:v1';
const DRAFT_KEY_PREFIX = 'cattenbox:article-draft:v1:';
const MAX_TRACKED_NEW_IDS = 50;
const MAX_STORED_DRAFTS = 25;

const inMemoryLocallyCreatedIds = new Set<string>();

export type StoredLocalArticleDraft = {
  articleId: string;
  scopeKey: string;
  title: string;
  content: JSONContent;
  updatedAt: number;
  dirty: boolean;
};

function readSessionIdList(): string[] {
  if (typeof window === 'undefined' || !window.sessionStorage) return [];
  try {
    const raw = window.sessionStorage.getItem(NEW_ARTICLES_SESSION_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function writeSessionIdList(ids: string[]): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(
      NEW_ARTICLES_SESSION_KEY,
      JSON.stringify(ids.slice(-MAX_TRACKED_NEW_IDS)),
    );
  } catch {
    // Ignore storage errors (e.g. Safari private mode quota)
  }
}

export function markLocallyCreatedArticle(articleId: string): string {
  const normalized = articleId.trim();
  if (!normalized) return articleId;
  inMemoryLocallyCreatedIds.add(normalized);
  const existing = readSessionIdList().filter((id) => id !== normalized);
  existing.push(normalized);
  writeSessionIdList(existing);
  return articleId;
}

export function isLocallyCreatedArticle(articleId: string | undefined | null): boolean {
  if (!articleId) return false;
  const normalized = articleId.trim();
  if (!normalized) return false;
  if (inMemoryLocallyCreatedIds.has(normalized)) return true;
  return readSessionIdList().includes(normalized);
}

export function clearLocallyCreatedArticle(articleId: string | undefined | null): void {
  if (!articleId) return;
  const normalized = articleId.trim();
  if (!normalized) return;
  inMemoryLocallyCreatedIds.delete(normalized);
  const next = readSessionIdList().filter((id) => id !== normalized);
  writeSessionIdList(next);
}

export function buildArticleDraftScopeKey(params: {
  userId?: string | null;
  workspaceId?: string | null;
  boardOwnerId?: string | null;
}): string {
  const owner = params.boardOwnerId?.trim() || params.userId?.trim() || 'local';
  const ws = params.workspaceId?.trim() || 'default';
  return `${owner}:${ws}`;
}

function storageKeyForDraft(scopeKey: string, articleId: string): string {
  return `${DRAFT_KEY_PREFIX}${scopeKey}:${articleId}`;
}

function readDraftIndex(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(DRAFT_INDEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

function writeDraftIndex(keys: string[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(DRAFT_INDEX_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Ignore quota errors
  }
}

export function writeLocalArticleDraft(draft: StoredLocalArticleDraft): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const key = storageKeyForDraft(draft.scopeKey, draft.articleId);
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
    const index = readDraftIndex().filter((item) => item !== key);
    index.push(key);
    while (index.length > MAX_STORED_DRAFTS) {
      const evicted = index.shift();
      if (evicted) {
        try {
          window.localStorage.removeItem(evicted);
        } catch {
          // Ignore
        }
      }
    }
    writeDraftIndex(index);
  } catch {
    // Ignore storage quota errors
  }
}

export function readLocalArticleDraft(
  scopeKey: string,
  articleId: string | undefined | null,
): StoredLocalArticleDraft | null {
  if (!articleId || typeof window === 'undefined' || !window.localStorage) return null;
  const key = storageKeyForDraft(scopeKey, articleId);
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLocalArticleDraft>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.title !== 'string' ||
      !parsed.content ||
      typeof parsed.content !== 'object' ||
      typeof parsed.updatedAt !== 'number'
    ) {
      return null;
    }
    return {
      articleId: typeof parsed.articleId === 'string' ? parsed.articleId : articleId,
      scopeKey: typeof parsed.scopeKey === 'string' ? parsed.scopeKey : scopeKey,
      title: parsed.title,
      content: parsed.content as JSONContent,
      updatedAt: parsed.updatedAt,
      dirty: Boolean(parsed.dirty),
    };
  } catch {
    return null;
  }
}

export function clearLocalArticleDraft(scopeKey: string, articleId: string | undefined | null): void {
  if (!articleId || typeof window === 'undefined' || !window.localStorage) return;
  const key = storageKeyForDraft(scopeKey, articleId);
  try {
    window.localStorage.removeItem(key);
    const index = readDraftIndex().filter((item) => item !== key);
    writeDraftIndex(index);
  } catch {
    // Ignore
  }
}
