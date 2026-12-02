import { BookmarkPlus, Clock, Eye, RefreshCw, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { Messages } from '@/i18n';
import { useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
import type { BoardSnapshot, BoardVersionSummary } from '@/types';

export type VersionHistoryDrawerProps = {
  open: boolean;
  apiEndpoint?: string;
  boardId: string;
  boardOwnerId?: string;
  shareToken?: string;
  workspaceId?: string;
  readOnly?: boolean;
  getToken?: () => Promise<string | null>;
  t: Messages;
  onOpenChange: (open: boolean) => void;
  onRestoreSnapshot: (snapshot: BoardSnapshot, revision?: number) => void;
};

type VersionDetailResponse = {
  version?: BoardVersionSummary & { snapshot?: BoardSnapshot };
  snapshot?: BoardSnapshot;
  revision?: number;
  shapeCount?: number;
  createdAt?: string;
  label?: string;
};

export function VersionHistoryDrawer({
  open,
  apiEndpoint,
  boardId,
  boardOwnerId,
  shareToken,
  workspaceId,
  readOnly = false,
  getToken: getTokenProp,
  t,
  onOpenChange,
  onRestoreSnapshot,
}: VersionHistoryDrawerProps) {
  const { getToken: authGetToken, isSignedIn, orgId } = useAppAuth();
  const resolveToken = useCallback(
    () =>
      getTokenProp
        ? getTokenProp()
        : orgId && orgId !== 'default'
          ? authGetToken({ organizationId: orgId, skipCache: true })
          : authGetToken(),
    [authGetToken, getTokenProp, orgId],
  );
  const endpoint = apiEndpoint?.replace(/\/$/, '');

  const [versions, setVersions] = useState<BoardVersionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingCheckpoint, setSavingCheckpoint] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewSnapshot, setPreviewSnapshot] = useState<BoardSnapshot | null>(null);
  const [previewRevision, setPreviewRevision] = useState<number | undefined>(undefined);
  const [previewCreatedAt, setPreviewCreatedAt] = useState<string | undefined>(undefined);

  const buildScopeQuery = useCallback(() => {
    const params = new URLSearchParams();
    if (workspaceId && (!boardOwnerId || workspaceId === orgId || workspaceId === 'default')) {
      params.set('workspaceId', workspaceId);
    }
    if (boardOwnerId) params.set('owner', boardOwnerId);
    if (shareToken) params.set('share', shareToken);
    const serialized = params.toString();
    return serialized ? `?${serialized}` : '';
  }, [boardOwnerId, orgId, shareToken, workspaceId]);

  const buildHeaders = useCallback(
    async (withJson = false): Promise<Record<string, string>> => {
      const token = isSignedIn ? await resolveToken() : null;
      const headers: Record<string, string> = {};
      if (withJson) headers['Content-Type'] = 'application/json';
      if (token) headers.Authorization = `Bearer ${token}`;
      if (shareToken) headers['X-Share-Token'] = shareToken;
      return headers;
    },
    [isSignedIn, resolveToken, shareToken],
  );

  const loadVersions = useCallback(async () => {
    if (!endpoint || !boardId || (!isSignedIn && !shareToken)) return;
    setLoading(true);
    try {
      const headers = await buildHeaders(false);
      const response = await fetch(
        `${endpoint}/boards/${encodeURIComponent(boardId)}/versions${buildScopeQuery()}`,
        { headers },
      );
      if (response.status === 404) {
        setVersions([]);
        return;
      }
      if (!response.ok) throw new Error('Failed to load versions');
      const data = (await response.json()) as { versions?: BoardVersionSummary[] } | BoardVersionSummary[];
      const list = Array.isArray(data) ? data : (data.versions ?? []);
      setVersions(list);
    } catch {
      showToast(t.loadFailed, 'error');
    } finally {
      setLoading(false);
    }
  }, [boardId, buildHeaders, buildScopeQuery, endpoint, isSignedIn, shareToken, t.loadFailed]);

  useEffect(() => {
    if (open) {
      setSelectedVersionId(null);
      setPreviewSnapshot(null);
      void loadVersions();
    }
  }, [open, loadVersions]);

  const handleSaveCheckpoint = async () => {
    if (readOnly || !endpoint || !boardId || !isSignedIn || savingCheckpoint) return;
    setSavingCheckpoint(true);
    try {
      const headers = await buildHeaders(true);
      const response = await fetch(
        `${endpoint}/boards/${encodeURIComponent(boardId)}/versions`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            workspaceId,
            ...(boardOwnerId ? { boardOwnerId } : {}),
            ...(shareToken ? { shareToken } : {}),
          }),
        },
      );
      if (!response.ok) throw new Error('Failed to save checkpoint');
      showToast(t.checkpointSaved, 'success');
      await loadVersions();
    } catch {
      showToast(t.saveFailed, 'error');
    } finally {
      setSavingCheckpoint(false);
    }
  };

  const handleSelectVersion = async (item: BoardVersionSummary) => {
    setSelectedVersionId(item.versionId);
    setPreviewRevision(item.revision);
    setPreviewCreatedAt(item.createdAt);
    if (!endpoint || !boardId || (!isSignedIn && !shareToken)) return;

    setPreviewLoading(true);
    try {
      const headers = await buildHeaders(false);
      const response = await fetch(
        `${endpoint}/boards/${encodeURIComponent(boardId)}/versions/${encodeURIComponent(item.versionId)}${buildScopeQuery()}`,
        { headers },
      );
      if (!response.ok) throw new Error('Failed to load version detail');
      const data = (await response.json()) as VersionDetailResponse;
      const snap = data.snapshot ?? data.version?.snapshot ?? null;
      setPreviewSnapshot(snap);
      if (typeof data.revision === 'number') setPreviewRevision(data.revision);
      else if (typeof data.version?.revision === 'number') setPreviewRevision(data.version.revision);
      if (data.createdAt ?? data.version?.createdAt) {
        setPreviewCreatedAt(data.createdAt ?? data.version?.createdAt);
      }
    } catch {
      showToast(t.loadFailed, 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleRestoreVersion = async (versionId: string) => {
    if (readOnly || !endpoint || !boardId || !isSignedIn || restoringId) return;
    setRestoringId(versionId);
    try {
      const headers = await buildHeaders(true);
      const response = await fetch(
        `${endpoint}/boards/${encodeURIComponent(boardId)}/versions/${encodeURIComponent(versionId)}/restore`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            workspaceId,
            ...(boardOwnerId ? { boardOwnerId } : {}),
            ...(shareToken ? { shareToken } : {}),
          }),
        },
      );
      if (!response.ok) throw new Error('Failed to restore version');
      const data = (await response.json()) as {
        snapshot?: BoardSnapshot;
        revision?: number;
        board?: { snapshot?: BoardSnapshot; revision?: number };
      };
      const restoredSnapshot = data.snapshot ?? data.board?.snapshot ?? previewSnapshot;
      const restoredRevision = data.revision ?? data.board?.revision ?? previewRevision;
      if (restoredSnapshot) {
        onRestoreSnapshot(restoredSnapshot, restoredRevision);
        showToast(t.versionRestored, 'success');
        onOpenChange(false);
      }
    } catch {
      showToast(t.saveFailed, 'error');
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[min(420px,92vw)] sm:max-w-[420px] glass-strong p-0">
        <SheetHeader className="border-b border-[color:var(--line)] p-4 pr-11">
          <div className="flex items-center gap-2">
            <Clock size={17} className="text-[color:var(--theme)]" />
            <SheetTitle className="font-extrabold text-slate-950 dark:text-slate-50">
              {t.versionHistory}
            </SheetTitle>
          </div>
          <SheetDescription className="text-xs text-slate-500 dark:text-slate-400">
            {t.versionHistorySubtitle}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-3 overflow-hidden px-4 pb-4">
          <div className="flex items-center justify-between gap-2">
            {!readOnly ? (
              <Button
                type="button"
                size="sm"
                disabled={!isSignedIn || savingCheckpoint}
                onClick={() => void handleSaveCheckpoint()}
              >
                <BookmarkPlus size={14} />
                {t.saveCheckpoint}
              </Button>
            ) : <span />}
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={t.refresh}
              disabled={loading || (!isSignedIn && !shareToken)}
              onClick={() => void loadVersions()}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </Button>
          </div>

          {selectedVersionId ? (
            <div className="grid gap-2 rounded-xl border border-[rgba(var(--theme-rgb),0.28)] bg-[rgba(var(--theme-rgb),0.06)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Eye size={13} className="text-[color:var(--theme)]" />
                  {previewRevision !== undefined ? `Rev #${previewRevision}` : t.versionHistory}
                </span>
                {previewCreatedAt ? (
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {new Date(previewCreatedAt).toLocaleString()}
                  </span>
                ) : null}
              </div>

              {previewLoading ? (
                <p className="m-0 text-xs text-slate-500">{t.loading}</p>
              ) : previewSnapshot ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {previewSnapshot.shapes.length} {t.objects} · {previewSnapshot.name}
                  </span>
                  {!readOnly ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={restoringId === selectedVersionId}
                      onClick={() => void handleRestoreVersion(selectedVersionId)}
                    >
                      <RotateCcw size={13} />
                      {t.restoreVersion}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex-1 space-y-2 overflow-y-auto pr-1">
            {!isSignedIn && !shareToken ? (
              <div className="rounded-xl border border-[color:var(--line)] bg-white/80 p-4 text-xs text-slate-500 dark:bg-slate-900/70">
                {t.authSetupRequired}
              </div>
            ) : loading && versions.length === 0 ? (
              <p className="m-0 text-xs font-semibold text-slate-500">{t.loading}</p>
            ) : versions.length === 0 ? (
              <div className="rounded-xl border border-[color:var(--line)] bg-white/80 p-4 text-center text-xs text-slate-500 dark:bg-slate-900/70 dark:text-slate-400">
                {t.noBoardVersions}
              </div>
            ) : (
              versions.map((item) => {
                const isSelected = item.versionId === selectedVersionId;
                return (
                  <div
                    key={item.versionId}
                    className={`grid gap-1.5 rounded-xl border p-3 transition-colors ${
                      isSelected
                        ? 'border-[color:var(--theme)] bg-[rgba(var(--theme-rgb),0.08)]'
                        : 'border-[color:var(--line)] bg-white/90 hover:bg-white dark:bg-slate-900/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSelectVersion(item)}
                        className="grid flex-1 cursor-pointer gap-0.5 text-left"
                      >
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {item.label || `Rev #${item.revision}`}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Rev #{item.revision} · {item.shapeCount} {t.objects} ·{' '}
                          {new Date(item.createdAt).toLocaleString()}
                        </span>
                      </button>
                      {!readOnly ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={restoringId === item.versionId}
                          onClick={async () => {
                            await handleSelectVersion(item);
                            await handleRestoreVersion(item.versionId);
                          }}
                        >
                          <RotateCcw size={12} />
                          {t.restoreVersion}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
