import {
  BookmarkPlus,
  Bot,
  Clock,
  Crown,
  Eye,
  GitCompareArrows,
  RefreshCw,
  RotateCcw,
  Sparkles,
  User,
} from 'lucide-react';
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
import type {
  BoardSnapshot,
  BoardVersionActorType,
  BoardVersionChangeSummary,
  BoardVersionSummary,
} from '@/types';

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
  onPreviewVersionDiff?: (version: BoardVersionSummary, snapshot: BoardSnapshot) => void;
  onUpgradePremium?: () => void;
};

type VersionListResponse =
  | BoardVersionSummary[]
  | {
      versions?: BoardVersionSummary[];
      truncated?: boolean;
      hasMore?: boolean;
      visibleLimit?: number;
      totalVersions?: number;
    };

type VersionDetailResponse = {
  version?: BoardVersionSummary & { snapshot?: BoardSnapshot };
  snapshot?: BoardSnapshot;
  revision?: number;
  shapeCount?: number;
  createdAt?: string;
  label?: string;
};

export function VersionProvenanceBadge({
  actorType = 'human',
  actorName,
  t,
}: {
  actorType?: BoardVersionActorType;
  actorName?: string;
  t: Messages;
}) {
  const kindLabel =
    actorType === 'mcp_agent'
      ? t.versionActorMcpAgent
      : actorType === 'ai_builtin'
        ? t.versionActorAi
        : t.versionActorHuman;

  const styleClass =
    actorType === 'mcp_agent'
      ? 'border-cyan-600/25 bg-cyan-500/10 text-cyan-800 dark:border-cyan-400/30 dark:bg-cyan-500/15 dark:text-cyan-200'
      : actorType === 'ai_builtin'
        ? 'border-purple-600/25 bg-purple-500/10 text-purple-800 dark:border-purple-400/30 dark:bg-purple-500/15 dark:text-purple-200'
        : 'border-[color:var(--line)] bg-slate-500/10 text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-slate-200';

  const trimmedName = actorName?.trim();

  return (
    <span
      data-slot="version-provenance-badge"
      data-actor-type={actorType}
      className={`inline-flex max-w-[200px] items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold leading-none ${styleClass}`}
    >
      {actorType === 'mcp_agent' ? (
        <Bot size={11} className="shrink-0" />
      ) : actorType === 'ai_builtin' ? (
        <Sparkles size={11} className="shrink-0" />
      ) : (
        <User size={11} className="shrink-0" />
      )}
      <span className="truncate">
        {trimmedName ? `${kindLabel} · ${trimmedName}` : kindLabel}
      </span>
    </span>
  );
}

export function VersionChangeSummaryPills({
  changeSummary,
}: {
  changeSummary?: BoardVersionChangeSummary | null;
}) {
  if (!changeSummary) return null;
  const added = changeSummary.added ?? 0;
  const modified = changeSummary.modified ?? 0;
  const deleted = changeSummary.deleted ?? 0;
  if (added === 0 && modified === 0 && deleted === 0) return null;

  return (
    <div data-slot="version-change-summary" className="flex flex-wrap items-center gap-1 text-[10px] font-bold">
      {added > 0 ? (
        <span className="rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
          +{added}
        </span>
      ) : null}
      {modified > 0 ? (
        <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-amber-800 dark:text-amber-300">
          ~{modified}
        </span>
      ) : null}
      {deleted > 0 ? (
        <span className="rounded-full bg-rose-500/12 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">
          -{deleted}
        </span>
      ) : null}
    </div>
  );
}

export function VersionHistoryRow({
  item,
  isSelected,
  readOnly,
  restoring,
  comparing,
  t,
  onSelect,
  onCompareDiff,
  onRestore,
}: {
  item: BoardVersionSummary;
  isSelected: boolean;
  readOnly: boolean;
  restoring: boolean;
  comparing: boolean;
  t: Messages;
  onSelect: () => void;
  onCompareDiff?: () => void;
  onRestore?: () => void;
}) {
  return (
    <div
      data-slot="version-history-row"
      data-version-id={item.versionId}
      className={`grid gap-2 rounded-xl border p-3 transition-colors ${
        isSelected
          ? 'border-[color:var(--theme)] bg-[rgba(var(--theme-rgb),0.08)]'
          : 'border-[color:var(--line)] bg-white/90 hover:bg-white dark:bg-slate-900/80'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onSelect}
          className="grid min-w-0 flex-1 cursor-pointer gap-1 text-left"
        >
          <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
            {item.label || `Rev #${item.revision}`}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <VersionProvenanceBadge
              actorType={item.actorType ?? 'human'}
              actorName={item.actorName}
              t={t}
            />
            <VersionChangeSummaryPills changeSummary={item.changeSummary} />
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Rev #{item.revision} · {item.shapeCount} {t.objects} ·{' '}
            {new Date(item.createdAt).toLocaleString()}
          </span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {onCompareDiff ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-slot="version-compare-diff-button"
            disabled={comparing}
            onClick={onCompareDiff}
          >
            <GitCompareArrows size={12} />
            {t.versionCompareDiff}
          </Button>
        ) : null}
        {!readOnly && onRestore ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={restoring}
            onClick={onRestore}
          >
            <RotateCcw size={12} />
            {t.restoreVersion}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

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
  onPreviewVersionDiff,
  onUpgradePremium,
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
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [savingCheckpoint, setSavingCheckpoint] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [comparingId, setComparingId] = useState<string | null>(null);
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
        setHistoryTruncated(false);
        return;
      }
      if (!response.ok) throw new Error('Failed to load versions');
      const data = (await response.json()) as VersionListResponse;
      const list = Array.isArray(data) ? data : (data.versions ?? []);
      setVersions(list);
      setHistoryTruncated(
        !Array.isArray(data) && Boolean(data.truncated || data.hasMore),
      );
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

  const fetchVersionDetailSnapshot = useCallback(
    async (item: BoardVersionSummary): Promise<BoardSnapshot | null> => {
      if (!endpoint || !boardId || (!isSignedIn && !shareToken)) return null;
      const headers = await buildHeaders(false);
      const response = await fetch(
        `${endpoint}/boards/${encodeURIComponent(boardId)}/versions/${encodeURIComponent(item.versionId)}${buildScopeQuery()}`,
        { headers },
      );
      if (!response.ok) throw new Error('Failed to load version detail');
      const data = (await response.json()) as VersionDetailResponse;
      const snap = data.snapshot ?? data.version?.snapshot ?? null;
      if (typeof data.revision === 'number') setPreviewRevision(data.revision);
      else if (typeof data.version?.revision === 'number') setPreviewRevision(data.version.revision);
      if (data.createdAt ?? data.version?.createdAt) {
        setPreviewCreatedAt(data.createdAt ?? data.version?.createdAt);
      }
      return snap;
    },
    [boardId, buildHeaders, buildScopeQuery, endpoint, isSignedIn, shareToken],
  );

  const handleSelectVersion = async (item: BoardVersionSummary) => {
    setSelectedVersionId(item.versionId);
    setPreviewRevision(item.revision);
    setPreviewCreatedAt(item.createdAt);
    if (!endpoint || !boardId || (!isSignedIn && !shareToken)) return;

    setPreviewLoading(true);
    try {
      const snap = await fetchVersionDetailSnapshot(item);
      setPreviewSnapshot(snap);
    } catch {
      showToast(t.loadFailed, 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleCompareVersionDiff = async (item: BoardVersionSummary) => {
    if (!onPreviewVersionDiff || comparingId) return;
    setComparingId(item.versionId);
    try {
      const snap =
        selectedVersionId === item.versionId && previewSnapshot
          ? previewSnapshot
          : await fetchVersionDetailSnapshot(item);
      if (snap) {
        onPreviewVersionDiff(item, snap);
        onOpenChange(false);
      }
    } catch {
      showToast(t.loadFailed, 'error');
    } finally {
      setComparingId(null);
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
              versions.map((item) => (
                <VersionHistoryRow
                  key={item.versionId}
                  item={item}
                  isSelected={item.versionId === selectedVersionId}
                  readOnly={readOnly}
                  restoring={restoringId === item.versionId}
                  comparing={comparingId === item.versionId}
                  t={t}
                  onSelect={() => void handleSelectVersion(item)}
                  onCompareDiff={
                    onPreviewVersionDiff ? () => void handleCompareVersionDiff(item) : undefined
                  }
                  onRestore={
                    !readOnly
                      ? () =>
                          void (async () => {
                            await handleSelectVersion(item);
                            await handleRestoreVersion(item.versionId);
                          })()
                      : undefined
                  }
                />
              ))
            )}

            {historyTruncated ? (
              <div
                data-slot="version-history-upgrade-card"
                className="grid gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] p-3"
              >
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-900 dark:text-amber-200">
                  <Crown size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{t.versionHistoryTruncatedTitle}</span>
                </div>
                <p className="m-0 text-[11px] leading-relaxed text-amber-900/80 dark:text-amber-200/80">
                  {t.versionHistoryTruncatedBody}
                </p>
                {onUpgradePremium ? (
                  <div>
                    <Button type="button" size="xs" onClick={onUpgradePremium}>
                      {t.collabUpgradeCta}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
