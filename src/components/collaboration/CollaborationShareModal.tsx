import {
  Check,
  Clock,
  Copy,
  Edit3,
  Eye,
  Globe,
  Link2,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  RotateCcw,
  Shield,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { showToast } from '@/lib/notifications';
import {
  canManageSharing,
  type BoardRole,
  type ShareLinkRole,
} from '@/types/collaboration';
import {
  buildShareLinkExpiryIso,
  createCollaborationApiClient,
  detectShareLinkExpiryPreset,
  isUpgradeRequiredError,
  type BoardCollaboratorsResponse,
  type CollaborationApiClient,
  type CollaborationEntitlements,
  type CollaboratorMember,
  type ShareLinkExpiryPreset,
  type ShareLinksByLevel,
  type TieredShareLink,
} from '@/features/collaboration/collaborationApi';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';
import {
  getBoardRoleLabel,
  getInitials,
  getRoleBadgeClassName,
} from './collaborationHelpers';

export type CollaborationShareTab = 'collaborators' | 'links';

export type LegacyPublicShareControls = {
  enabled: boolean;
  publicUrl: string;
  includeArticles: boolean;
  allowPublicComments: boolean;
  busy?: boolean;
  onToggleEnabled: (enabled: boolean) => void | Promise<void>;
  onToggleIncludeArticles?: (include: boolean) => void | Promise<void>;
  onToggleAllowPublicComments?: (allow: boolean) => void | Promise<void>;
  onCopyUrl?: () => void | Promise<void>;
  onResetUrl?: () => void | Promise<void>;
};

export type CollaborationShareModalProps = {
  /** Whether the modal is open. Defaults to `true` when conditionally mounted. */
  open?: boolean;
  boardId: string;
  boardOwnerId?: string;
  shareToken?: string;
  workspaceId: string;
  apiEndpoint?: string;
  articleCount?: number;
  getToken: () => Promise<string | null>;
  /** Persist the board before the first share/invite so the DB row exists. */
  ensureSaved?: () => Promise<boolean>;
  onClose: () => void;
  /** Triggered when a Free workspace user clicks an upgrade CTA. */
  onUpgradePremium?: () => void;
  /** Optional fallback role when non-owner opens modal (GET /collaborators returns 403). */
  currentRole?: BoardRole;
  /** Initial active tab (`'collaborators'` or `'links'`). Defaults to `'collaborators'`. */
  initialTab?: CollaborationShareTab;
  /** Optional hydrated payload (skips initial fetch when provided; useful for Wave 4 preload or tests). */
  initialData?: BoardCollaboratorsResponse | null;
  /** Optional backward-compatible public board showcase controls (articles, legacy public link). */
  legacyPublicShare?: LegacyPublicShareControls | null;
  /** Optional custom API client instance (for tests or shared client injection). */
  apiClient?: CollaborationApiClient;
  /** Optional origin prefix used to build copyable share URLs. Defaults to `window.location.origin`. */
  shareOrigin?: string;
  t: Messages;
};

const DEFAULT_FREE_ENTITLEMENTS: CollaborationEntitlements = {
  tier: 'free',
  isPremium: false,
  maxConcurrentEditors: 3,
  maxActiveDrafts: 1,
  maxVisibleVersions: 10,
  canInviteExternalCollaborators: false,
  canCreatePrivilegedShareLinks: false,
};

const EMPTY_SHARE_LINKS: ShareLinksByLevel = {
  viewer: null,
  commenter: null,
  editor: null,
};

const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SHARE_LINK_LEVELS: readonly ShareLinkRole[] = ['viewer', 'commenter', 'editor'];

function ToggleSwitch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
        checked
          ? 'bg-[color:var(--theme)]'
          : 'bg-slate-300 dark:bg-slate-700',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform duration-150 motion-reduce:transition-none',
          checked ? 'translate-x-5' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

function formatExpiryDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Computes whether a collaborator row is the board's sole remaining owner.
 * Accounts for the implicit board/workspace owner (who owns the board row even when
 * not listed in `board_members`) so promoting a collaborator to `owner` never
 * falsely locks their role-change or remove controls.
 */
export function isCollaboratorSoleOwner(
  member: Pick<CollaboratorMember, 'role' | 'memberUserId' | 'boardOwnerId'>,
  activeCollaborators: ReadonlyArray<Pick<CollaboratorMember, 'role' | 'memberUserId' | 'boardOwnerId'>>,
  boardOwnerId?: string,
): boolean {
  if (member.role !== 'owner') return false;
  const resolvedBoardOwnerId = boardOwnerId || member.boardOwnerId;
  const explicitOwners = activeCollaborators.filter((m) => m.role === 'owner');
  const rootOwnerIncludedExplicitly = Boolean(
    resolvedBoardOwnerId &&
      explicitOwners.some((m) => m.memberUserId === resolvedBoardOwnerId),
  );
  const implicitWorkspaceOwnerCount = resolvedBoardOwnerId && !rootOwnerIncludedExplicitly ? 1 : 0;
  const totalOwners = explicitOwners.length + implicitWorkspaceOwnerCount;
  return totalOwners <= 1;
}

export function CollaborationShareModal({
  open = true,
  boardId,
  boardOwnerId,
  shareToken,
  workspaceId,
  apiEndpoint,
  articleCount = 0,
  getToken,
  ensureSaved,
  onClose,
  onUpgradePremium,
  currentRole,
  initialTab = 'collaborators',
  initialData = null,
  legacyPublicShare = null,
  apiClient,
  shareOrigin,
  t,
}: CollaborationShareModalProps) {
  const client = useMemo(
    () => apiClient ?? createCollaborationApiClient({ apiEndpoint, getToken }),
    [apiClient, apiEndpoint, getToken],
  );

  const [activeTab, setActiveTab] = useState<CollaborationShareTab>(initialTab);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [role, setRole] = useState<BoardRole>(initialData?.role ?? currentRole ?? 'owner');
  const [entitlements, setEntitlements] = useState<CollaborationEntitlements>(
    initialData?.entitlements ?? DEFAULT_FREE_ENTITLEMENTS,
  );
  const [collaborators, setCollaborators] = useState<CollaboratorMember[]>(
    initialData?.collaborators ?? [],
  );
  const [shareLinks, setShareLinks] = useState<ShareLinksByLevel>(
    initialData?.shareLinks ?? EMPTY_SHARE_LINKS,
  );

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<BoardRole, 'owner'>>('editor');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [showUpgradeCard, setShowUpgradeCard] = useState(false);

  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [busyLinkLevel, setBusyLinkLevel] = useState<ShareLinkRole | null>(null);
  const [confirmingResetLevel, setConfirmingResetLevel] = useState<ShareLinkRole | null>(null);
  const [confirmingLegacyReset, setConfirmingLegacyReset] = useState(false);
  const [copiedLevel, setCopiedLevel] = useState<ShareLinkRole | 'legacy' | null>(null);

  const titleId = useId();
  const collaboratorsTabId = useId();
  const linksTabId = useId();
  const collaboratorsPanelId = useId();
  const linksPanelId = useId();

  const isOwner = canManageSharing(role);
  const resolvedOrigin =
    shareOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '');

  const [resolvedBoardOwnerId, setResolvedBoardOwnerId] = useState<string | undefined>(
    initialData?.boardOwnerId ?? boardOwnerId,
  );
  const effectiveBoardOwnerId = resolvedBoardOwnerId ?? boardOwnerId;

  const loadCollaborationState = useCallback(async () => {
    setLoading(true);
    try {
      const data = await client.fetchCollaborators(boardId, {
        workspaceId,
        boardOwnerId,
        shareToken,
      });
      setRole(data.role);
      setEntitlements(data.entitlements);
      setCollaborators(data.collaborators);
      setShareLinks(data.shareLinks);
      if (data.boardOwnerId) {
        setResolvedBoardOwnerId(data.boardOwnerId);
      }
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'status' in error &&
        (error as { status?: number }).status === 403
      ) {
        setRole(currentRole && !canManageSharing(currentRole) ? currentRole : 'viewer');
      } else {
        showToast(t.shareBoardUpdateFailed, 'error');
      }
    } finally {
      setLoading(false);
    }
  }, [boardId, boardOwnerId, client, currentRole, shareToken, t.shareBoardUpdateFailed, workspaceId]);

  useEffect(() => {
    if (!open || initialData) return;
    if (currentRole && !canManageSharing(currentRole)) {
      setRole(currentRole);
      setLoading(false);
      return;
    }
    void loadCollaborationState();
  }, [open, initialData, currentRole, loadCollaborationState]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const activeCollaborators = collaborators.filter((member) => member.status !== 'revoked');
  const shouldShowUpgradeGuide =
    isOwner && (showUpgradeCard || !entitlements.canInviteExternalCollaborators);

  const buildShareUrl = (link: TieredShareLink | null): string => {
    if (!link?.sharePath) return '';
    return resolvedOrigin ? `${resolvedOrigin}${link.sharePath}` : link.sharePath;
  };

  const handleCopyText = async (url: string, key: ShareLinkRole | 'legacy') => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLevel(key);
      showToast(t.linkCopied, 'success');
      setTimeout(() => {
        setCopiedLevel((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      showToast(t.collabActionFailed, 'error');
    }
  };

  const handleInviteSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setInviteError(null);

    if (!isOwner) return;

    if (!entitlements.canInviteExternalCollaborators) {
      setShowUpgradeCard(true);
      return;
    }

    const trimmedEmail = inviteEmail.trim().toLowerCase();
    if (!SIMPLE_EMAIL_PATTERN.test(trimmedEmail)) {
      setInviteError(t.collabInviteInvalidEmail);
      return;
    }

    setInviting(true);
    try {
      if (ensureSaved && !(await ensureSaved())) return;
      const result = await client.inviteCollaborator(boardId, {
        email: trimmedEmail,
        role: inviteRole,
        workspaceId,
        boardOwnerId,
        shareToken,
      });
      setCollaborators((prev) => {
        const exists = prev.some((m) => m.memberId === result.collaborator.memberId);
        return exists
          ? prev.map((m) =>
              m.memberId === result.collaborator.memberId ? result.collaborator : m,
            )
          : [result.collaborator, ...prev];
      });
      setInviteEmail('');
      showToast(t.collabInviteSuccess, 'success');
    } catch (error) {
      if (isUpgradeRequiredError(error)) {
        if (error.entitlements) {
          setEntitlements(error.entitlements);
        }
        setShowUpgradeCard(true);
      } else {
        setInviteError(t.collabActionFailed);
        showToast(t.collabActionFailed, 'error');
      }
    } finally {
      setInviting(false);
    }
  };

  const handleUpdateMemberRole = async (memberId: string, nextRole: BoardRole) => {
    if (!isOwner) return;
    setBusyMemberId(memberId);
    try {
      const result = await client.updateCollaboratorRole(boardId, memberId, {
        role: nextRole,
        workspaceId,
        boardOwnerId,
        shareToken,
      });
      setCollaborators((prev) =>
        prev.map((m) => (m.memberId === memberId ? result.collaborator : m)),
      );
      showToast(t.collabRoleUpdated, 'success');
    } catch {
      showToast(t.collabActionFailed, 'error');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    if (!isOwner) return;
    setBusyMemberId(memberId);
    try {
      await client.removeCollaborator(boardId, memberId, { workspaceId, boardOwnerId, shareToken });
      setCollaborators((prev) => prev.filter((m) => m.memberId !== memberId));
      showToast(t.collabMemberRemoved, 'success');
    } catch {
      showToast(t.collabActionFailed, 'error');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleToggleShareLink = async (level: ShareLinkRole, nextEnabled: boolean) => {
    if (!isOwner) return;
    const isPrivileged = level === 'commenter' || level === 'editor';
    if (nextEnabled && isPrivileged && !entitlements.canCreatePrivilegedShareLinks) {
      setShowUpgradeCard(true);
      return;
    }

    setBusyLinkLevel(level);
    try {
      if (nextEnabled && ensureSaved && !(await ensureSaved())) return;
      const result = await client.updateShareLink(boardId, {
        role: level,
        enabled: nextEnabled,
        workspaceId,
        boardOwnerId,
        shareToken,
      });
      setShareLinks((prev) => ({
        ...prev,
        [level]: result.shareLink,
      }));
      if (!nextEnabled) {
        setConfirmingResetLevel((current) => (current === level ? null : current));
      }
    } catch (error) {
      if (isUpgradeRequiredError(error)) {
        if (error.entitlements) {
          setEntitlements(error.entitlements);
        }
        setShowUpgradeCard(true);
      } else {
        showToast(t.shareBoardUpdateFailed, 'error');
      }
    } finally {
      setBusyLinkLevel(null);
    }
  };

  const handleChangeShareLinkExpiry = async (
    level: ShareLinkRole,
    preset: ShareLinkExpiryPreset,
  ) => {
    if (!isOwner) return;
    if (preset !== 'never' && !entitlements.canCreatePrivilegedShareLinks) {
      setShowUpgradeCard(true);
      return;
    }
    const existing = shareLinks[level];
    if (!existing?.enabled) return;

    setBusyLinkLevel(level);
    try {
      const result = await client.updateShareLink(boardId, {
        role: level,
        enabled: true,
        expiresAt: buildShareLinkExpiryIso(preset),
        includeArticles: existing.includeArticles,
        requireAuth: existing.requireAuth,
        workspaceId,
        boardOwnerId,
        shareToken,
      });
      setShareLinks((prev) => ({
        ...prev,
        [level]: result.shareLink,
      }));
    } catch (error) {
      if (isUpgradeRequiredError(error)) {
        if (error.entitlements) {
          setEntitlements(error.entitlements);
        }
        setShowUpgradeCard(true);
      } else {
        showToast(t.shareBoardUpdateFailed, 'error');
      }
    } finally {
      setBusyLinkLevel(null);
    }
  };

  const handleToggleShareLinkArticles = async (
    level: ShareLinkRole,
    includeArticles: boolean,
  ) => {
    if (!isOwner) return;
    const existing = shareLinks[level];
    if (!existing?.enabled) return;

    setBusyLinkLevel(level);
    try {
      if (includeArticles && ensureSaved && !(await ensureSaved())) return;
      const result = await client.updateShareLink(boardId, {
        role: level,
        enabled: true,
        includeArticles,
        requireAuth: existing.requireAuth,
        workspaceId,
        boardOwnerId,
        shareToken,
      });
      setShareLinks((prev) => ({
        ...prev,
        [level]: result.shareLink,
      }));
    } catch {
      showToast(t.shareBoardUpdateFailed, 'error');
    } finally {
      setBusyLinkLevel(null);
    }
  };

  const handleResetShareLink = async (level: ShareLinkRole) => {
    if (!isOwner) return;
    setBusyLinkLevel(level);
    try {
      const result = await client.resetShareLink(boardId, level, {
        workspaceId,
        boardOwnerId,
        shareToken,
      });
      setShareLinks((prev) => ({
        ...prev,
        [level]: result.shareLink,
      }));
      setConfirmingResetLevel(null);
      showToast(t.collabLinkResetSuccess, 'success');
    } catch (error) {
      if (isUpgradeRequiredError(error)) {
        setShowUpgradeCard(true);
      } else {
        showToast(t.shareBoardUpdateFailed, 'error');
      }
    } finally {
      setBusyLinkLevel(null);
    }
  };

  const renderUpgradeCard = () => (
    <div
      data-slot="premium-upgrade-guide-card"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[rgba(var(--theme-rgb),0.24)] bg-[rgba(var(--theme-rgb),0.06)] p-3.5 dark:border-[rgba(var(--theme-rgb),0.36)] dark:bg-[rgba(var(--theme-rgb),0.14)]"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-[rgba(var(--theme-rgb),0.14)] text-[color:var(--theme)]"
        >
          <Sparkles size={16} />
        </span>
        <div className="grid gap-0.5">
          <p className="m-0 text-xs font-extrabold text-slate-900 dark:text-slate-50">
            {t.collabUpgradeExternalTitle}
          </p>
          <p className="m-0 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {t.collabUpgradeExternalBody}
          </p>
        </div>
      </div>
      {onUpgradePremium ? (
        <Button
          type="button"
          size="sm"
          data-slot="modal-upgrade-premium-button"
          onClick={onUpgradePremium}
        >
          <Sparkles size={13} />
          {t.collabUpgradeCta}
        </Button>
      ) : null}
    </div>
  );

  const getLinkCardMeta = (level: ShareLinkRole) => {
    switch (level) {
      case 'viewer':
        return {
          title: t.collabLinkViewerTitle,
          hint: t.collabLinkViewerHint,
          requiresSignIn: false,
          privileged: false,
          icon: <Eye size={15} className="text-slate-600 dark:text-slate-300" />,
        };
      case 'commenter':
        return {
          title: t.collabLinkCommenterTitle,
          hint: t.collabLinkCommenterHint,
          requiresSignIn: true,
          privileged: true,
          icon: <MessageSquare size={15} className="text-amber-600 dark:text-amber-400" />,
        };
      case 'editor':
        return {
          title: t.collabLinkEditorTitle,
          hint: t.collabLinkEditorHint,
          requiresSignIn: true,
          privileged: true,
          icon: <Edit3 size={15} className="text-emerald-600 dark:text-emerald-400" />,
        };
    }
  };

  return (
    <div
      role="presentation"
      data-slot="collaboration-share-backdrop"
      onMouseDown={onClose}
      className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/35 p-5 backdrop-blur-sm"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-slot="collaboration-share-modal"
        onMouseDown={(event) => event.stopPropagation()}
        className="glass-strong grid max-h-[min(840px,calc(100vh-40px))] w-[min(640px,calc(100vw-32px))] gap-4 overflow-auto rounded-xl p-5 text-left"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <h2
              id={titleId}
              className="m-0 text-lg font-extrabold tracking-tight text-slate-950 dark:text-slate-50"
            >
              {t.collabShareModalTitle}
            </h2>
            <p className="m-0 text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.collabShareModalSubtitle}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t.close}
            onClick={onClose}
          >
            <X size={16} />
          </Button>
        </div>

        {/* Segmented Dual-Tab Control */}
        <div
          role="tablist"
          aria-label={t.collabShareModalTitle}
          className="grid grid-cols-2 gap-1 rounded-xl border border-[color:var(--line)] bg-slate-900/[0.04] p-1 dark:border-white/10 dark:bg-white/[0.05]"
        >
          <button
            id={collaboratorsTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === 'collaborators'}
            aria-controls={collaboratorsPanelId}
            data-slot="tab-collaborators"
            onClick={() => setActiveTab('collaborators')}
            className={cn(
              'inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--theme)] motion-reduce:transition-none',
              activeTab === 'collaborators'
                ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100',
            )}
          >
            <Users size={14} />
            <span>{t.collabTabCollaborators}</span>
            {activeCollaborators.length > 0 ? (
              <span className="rounded-full bg-slate-900/8 px-1.5 py-0.2 text-[10px] font-bold text-slate-600 dark:bg-white/12 dark:text-slate-300">
                {activeCollaborators.length}
              </span>
            ) : null}
          </button>

          <button
            id={linksTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === 'links'}
            aria-controls={linksPanelId}
            data-slot="tab-share-links"
            onClick={() => setActiveTab('links')}
            className={cn(
              'inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--theme)] motion-reduce:transition-none',
              activeTab === 'links'
                ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100',
            )}
          >
            <Link2 size={14} />
            <span>{t.collabTabShareLinks}</span>
          </button>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
            <span>{t.shareBoardLoading}</span>
          </div>
        ) : null}

        {/* TAB 1: Collaborators */}
        {activeTab === 'collaborators' ? (
          <div
            id={collaboratorsPanelId}
            role="tabpanel"
            aria-labelledby={collaboratorsTabId}
            data-slot="panel-collaborators"
            className="grid gap-3.5"
          >
            {isOwner ? (
              <form onSubmit={(event) => void handleInviteSubmit(event)} className="grid gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[200px] flex-1">
                    <Mail
                      size={14}
                      aria-hidden="true"
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <Input
                      type="email"
                      value={inviteEmail}
                      onChange={(event) => {
                        setInviteEmail(event.target.value);
                        if (inviteError) setInviteError(null);
                      }}
                      placeholder={t.collabInviteEmailPlaceholder}
                      aria-label={t.collabInviteEmailPlaceholder}
                      aria-invalid={Boolean(inviteError)}
                      disabled={inviting}
                      className="bg-white pl-8 dark:bg-slate-900/70"
                    />
                  </div>

                  <select
                    aria-label={t.collabTabCollaborators}
                    value={inviteRole}
                    disabled={inviting}
                    onChange={(event) =>
                      setInviteRole(event.target.value as Exclude<BoardRole, 'owner'>)
                    }
                    className="h-8 rounded-lg border border-input bg-white px-2.5 text-xs font-semibold text-slate-800 outline-none transition-colors focus-visible:border-[color:var(--theme)] focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] dark:bg-slate-900/70 dark:text-slate-100"
                  >
                    <option value="editor">{t.collabRoleEditor}</option>
                    <option value="commenter">{t.collabRoleCommenter}</option>
                    <option value="viewer">{t.collabRoleViewer}</option>
                  </select>

                  <Button
                    type="submit"
                    size="default"
                    disabled={inviting}
                    data-slot="invite-collaborator-submit"
                  >
                    {inviting ? (
                      <>
                        <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
                        {t.collabInviting}
                      </>
                    ) : (
                      <>
                        <UserPlus size={14} />
                        {t.collabInviteButton}
                      </>
                    )}
                  </Button>
                </div>

                {inviteError ? (
                  <p role="alert" className="m-0 text-xs font-semibold text-rose-600 dark:text-rose-400">
                    {inviteError}
                  </p>
                ) : null}
              </form>
            ) : (
              <div
                data-slot="readonly-members-notice"
                className="flex items-center gap-2 rounded-xl border border-[color:var(--line)] bg-slate-900/[0.03] px-3 py-2.5 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300"
              >
                <Shield size={14} className="shrink-0 text-slate-500 dark:text-slate-400" />
                <span>{t.collabReadOnlyMembersHint}</span>
              </div>
            )}

            {/* Inline Premium Upgrade Guide for Free Workspaces */}
            {shouldShowUpgradeGuide ? renderUpgradeCard() : null}

            {/* Existing Collaborators List */}
            <div className="grid gap-1.5">
              {activeCollaborators.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[color:var(--line)] px-4 py-6 text-center text-xs font-semibold text-slate-500 dark:border-white/12 dark:text-slate-400">
                  {t.collabNoCollaborators}
                </div>
              ) : (
                <ul role="list" className="m-0 grid list-none gap-1.5 p-0">
                  {activeCollaborators.map((member) => {
                    const label = member.invitedEmail || member.memberUserId || member.memberId;
                    const busy = busyMemberId === member.memberId;
                    const isSoleOwner = isCollaboratorSoleOwner(
                      member,
                      activeCollaborators,
                      effectiveBoardOwnerId,
                    );

                    return (
                      <li
                        key={member.memberId}
                        data-slot="collaborator-member-item"
                        data-member-id={member.memberId}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[color:var(--line)] bg-white/80 px-3 py-2 dark:border-white/10 dark:bg-slate-900/60"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="grid size-8 shrink-0 place-items-center rounded-full bg-[rgba(var(--theme-rgb),0.12)] text-xs font-extrabold text-[color:var(--theme)]"
                          >
                            {getInitials(label)}
                          </span>
                          <div className="min-w-0">
                            <p className="m-0 truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                              {label}
                            </p>
                            <div className="mt-0.5 flex items-center gap-1.5">
                              <span
                                className={cn(
                                  'inline-flex rounded-full px-1.5 py-0.2 text-[10px] font-bold',
                                  member.status === 'active'
                                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-500/12 text-amber-800 dark:text-amber-300',
                                )}
                              >
                                {member.status === 'active'
                                  ? t.collabStatusActive
                                  : t.collabStatusPending}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {isOwner ? (
                            <>
                              <select
                                aria-label={`${label} role`}
                                value={member.role}
                                disabled={busy || isSoleOwner}
                                onChange={(event) =>
                                  void handleUpdateMemberRole(
                                    member.memberId,
                                    event.target.value as BoardRole,
                                  )
                                }
                                className="h-7 rounded-lg border border-input bg-white px-2 text-xs font-semibold text-slate-800 outline-none focus-visible:border-[color:var(--theme)] focus-visible:ring-2 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] disabled:opacity-50 dark:bg-slate-900 dark:text-slate-100"
                              >
                                <option value="owner">{t.collabRoleOwner}</option>
                                <option value="editor">{t.collabRoleEditor}</option>
                                <option value="commenter">{t.collabRoleCommenter}</option>
                                <option value="viewer">{t.collabRoleViewer}</option>
                              </select>

                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`${t.collabRemoveMember} ${label}`}
                                title={t.collabRemoveMember}
                                disabled={busy || isSoleOwner}
                                onClick={() => void handleRemoveMember(member.memberId)}
                                className="text-slate-500 hover:bg-rose-500/10 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
                              >
                                <Trash2 size={14} />
                              </Button>
                            </>
                          ) : (
                            <span
                              className={cn(
                                'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold',
                                getRoleBadgeClassName(member.role),
                              )}
                            >
                              {getBoardRoleLabel(member.role, t)}
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : null}

        {/* TAB 2: Tiered Share Links */}
        {activeTab === 'links' ? (
          <div
            id={linksPanelId}
            role="tabpanel"
            aria-labelledby={linksTabId}
            data-slot="panel-share-links"
            className="grid gap-3"
          >
            {!isOwner ? (
              <div
                data-slot="readonly-links-notice"
                className="flex items-center gap-2 rounded-xl border border-[color:var(--line)] bg-slate-900/[0.03] px-3 py-2.5 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300"
              >
                <Shield size={14} className="shrink-0 text-slate-500 dark:text-slate-400" />
                <span>{t.collabReadOnlyMembersHint}</span>
              </div>
            ) : null}

            {isOwner && (showUpgradeCard || !entitlements.canCreatePrivilegedShareLinks)
              ? renderUpgradeCard()
              : null}

            {SHARE_LINK_LEVELS.map((level) => {
              const meta = getLinkCardMeta(level);
              const link = shareLinks[level];
              const enabled = Boolean(link?.enabled);
              const url = buildShareUrl(link);
              const busy = busyLinkLevel === level;
              const lockedByPlan =
                meta.privileged && !entitlements.canCreatePrivilegedShareLinks;
              const expiryPreset = detectShareLinkExpiryPreset(link?.expiresAt ?? null);
              const expiryLabel = formatExpiryDate(link?.expiresAt ?? null);

              return (
                <div
                  key={level}
                  data-slot="tiered-share-link-card"
                  data-level={level}
                  className="grid gap-3 rounded-xl border border-[color:var(--line)] bg-white/80 p-3.5 dark:border-white/10 dark:bg-slate-900/60"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-[color:var(--line)] bg-slate-50 dark:border-white/10 dark:bg-slate-800/80"
                      >
                        {meta.icon}
                      </span>
                      <div className="grid gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-extrabold text-slate-950 dark:text-slate-50">
                            {meta.title}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full border border-[color:var(--line)] bg-slate-900/[0.04] px-2 py-0.2 text-[10px] font-bold text-slate-600 dark:border-white/12 dark:bg-white/8 dark:text-slate-300">
                            {meta.requiresSignIn ? <Lock size={9} /> : <Globe size={9} />}
                            {meta.requiresSignIn
                              ? t.collabLinkRequiresSignIn
                              : t.collabLinkNoSignIn}
                          </span>
                          {lockedByPlan ? (
                            <span
                              data-slot="premium-lock-badge"
                              className="inline-flex items-center gap-0.5 rounded-full bg-[rgba(var(--theme-rgb),0.12)] px-2 py-0.2 text-[10px] font-extrabold text-[color:var(--theme)]"
                            >
                              <Sparkles size={9} />
                              {t.collabPremiumBadge}
                            </span>
                          ) : null}
                        </div>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {meta.hint}
                        </span>
                      </div>
                    </div>

                    <ToggleSwitch
                      checked={enabled}
                      disabled={!isOwner || busy}
                      label={meta.title}
                      onChange={(next) => void handleToggleShareLink(level, next)}
                    />
                  </div>

                  {enabled && url ? (
                    <div className="grid gap-2.5 border-t border-[color:var(--line)] pt-2.5 dark:border-white/10">
                      <div className="flex items-center gap-2">
                        <Input
                          readOnly
                          value={url}
                          aria-label={meta.title}
                          onFocus={(event) => event.currentTarget.select()}
                          className="bg-slate-50/80 text-xs font-medium dark:bg-slate-950/60"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleCopyText(url, level)}
                        >
                          {copiedLevel === level ? <Check size={13} /> : <Copy size={13} />}
                          {copiedLevel === level ? t.linkCopied : t.shareBoardCopyLink}
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Clock size={13} className="text-slate-400" />
                          <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            {t.collabLinkExpiryLabel}
                          </label>
                          <select
                            aria-label={`${meta.title} ${t.collabLinkExpiryLabel}`}
                            value={expiryPreset}
                            disabled={!isOwner || busy}
                            onChange={(event) =>
                              void handleChangeShareLinkExpiry(
                                level,
                                event.target.value as ShareLinkExpiryPreset,
                              )
                            }
                            className="h-7 rounded-lg border border-input bg-white px-2 text-xs font-semibold text-slate-800 outline-none focus-visible:border-[color:var(--theme)] focus-visible:ring-2 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] disabled:opacity-50 dark:bg-slate-900 dark:text-slate-100"
                          >
                            <option value="never">{t.collabLinkExpiryNever}</option>
                            <option value="7d">{t.collabLinkExpiry7d}</option>
                            <option value="30d">{t.collabLinkExpiry30d}</option>
                          </select>
                          {expiryLabel ? (
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {t.collabLinkExpiresOn(expiryLabel)}
                            </span>
                          ) : null}
                        </div>

                        {isOwner ? (
                          <button
                            type="button"
                            disabled={busy}
                            data-slot="reset-link-trigger"
                            onClick={() =>
                              setConfirmingResetLevel((curr) =>
                                curr === level ? null : level,
                              )
                            }
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-slate-500 transition-colors hover:bg-rose-500/10 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--theme)] disabled:opacity-50 dark:text-slate-400 dark:hover:text-rose-400"
                          >
                            <RotateCcw size={12} />
                            {t.collabLinkReset}
                          </button>
                        ) : null}
                      </div>

                      {level === 'viewer' && articleCount > 0 && isOwner ? (
                        <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-900/[0.03] px-2.5 py-2 dark:bg-white/[0.04]">
                          <div className="grid gap-0.5">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                              {t.shareBoardIncludeArticles.replace(
                                '{count}',
                                String(articleCount),
                              )}
                            </span>
                            {link?.includeArticles ? (
                              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                {t.shareBoardIncludeArticlesWarning}
                              </span>
                            ) : null}
                          </div>
                          <ToggleSwitch
                            checked={Boolean(link?.includeArticles)}
                            disabled={busy}
                            label={t.shareBoardIncludeArticles.replace(
                              '{count}',
                              String(articleCount),
                            )}
                            onChange={(includeArticles) =>
                              void handleToggleShareLinkArticles(level, includeArticles)
                            }
                          />
                        </div>
                      ) : null}

                      {confirmingResetLevel === level ? (
                        <div
                          data-slot="reset-link-confirm-box"
                          className="grid gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] p-3"
                        >
                          <p className="m-0 text-xs font-extrabold text-rose-800 dark:text-rose-200">
                            {t.collabLinkResetConfirmTitle}
                          </p>
                          <p className="m-0 text-xs leading-relaxed text-rose-700/90 dark:text-rose-200/85">
                            {t.collabLinkResetConfirmBody}
                          </p>
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="destructive"
                              size="xs"
                              disabled={busy}
                              data-slot="reset-link-confirm-button"
                              onClick={() => void handleResetShareLink(level)}
                            >
                              {t.shareBoardResetConfirm}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={busy}
                              onClick={() => setConfirmingResetLevel(null)}
                            >
                              {t.shareBoardResetCancel}
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}

            {/* Backward-compatible Public Board Showcase section */}
            {legacyPublicShare ? (
              <div
                data-slot="legacy-public-share-section"
                className="grid gap-3 rounded-xl border border-[color:var(--line)] bg-slate-900/[0.025] p-3.5 dark:border-white/10 dark:bg-white/[0.03]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="grid gap-0.5">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t.collabPublicLegacySectionTitle}
                    </span>
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {t.shareBoardPublicAccess}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {t.shareBoardPublicAccessHint}
                    </span>
                  </div>
                  <ToggleSwitch
                    checked={legacyPublicShare.enabled}
                    disabled={!isOwner || legacyPublicShare.busy}
                    label={t.shareBoardPublicAccess}
                    onChange={(enabled) => void legacyPublicShare.onToggleEnabled(enabled)}
                  />
                </div>

                {legacyPublicShare.enabled && legacyPublicShare.publicUrl ? (
                  <div className="grid gap-2.5 border-t border-[color:var(--line)] pt-2.5 dark:border-white/10">
                    <div className="flex items-center gap-2">
                      <Input
                        readOnly
                        value={legacyPublicShare.publicUrl}
                        aria-label={t.shareBoardPublicAccess}
                        onFocus={(event) => event.currentTarget.select()}
                        className="bg-white/80 text-xs dark:bg-slate-950/60"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          legacyPublicShare.onCopyUrl
                            ? void legacyPublicShare.onCopyUrl()
                            : void handleCopyText(legacyPublicShare.publicUrl, 'legacy')
                        }
                      >
                        {copiedLevel === 'legacy' ? <Check size={13} /> : <Copy size={13} />}
                        {copiedLevel === 'legacy' ? t.linkCopied : t.shareBoardCopyLink}
                      </Button>
                    </div>

                    {articleCount > 0 && legacyPublicShare.onToggleIncludeArticles ? (
                      <div className="flex items-center justify-between gap-3">
                        <div className="grid gap-0.5">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                            {t.shareBoardIncludeArticles.replace(
                              '{count}',
                              String(articleCount),
                            )}
                          </span>
                          {legacyPublicShare.includeArticles ? (
                            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              {t.shareBoardIncludeArticlesWarning}
                            </span>
                          ) : null}
                        </div>
                        <ToggleSwitch
                          checked={legacyPublicShare.includeArticles}
                          disabled={!isOwner || legacyPublicShare.busy}
                          label={t.shareBoardIncludeArticles.replace(
                            '{count}',
                            String(articleCount),
                          )}
                          onChange={(next) =>
                            void legacyPublicShare.onToggleIncludeArticles?.(next)
                          }
                        />
                      </div>
                    ) : null}

                    {legacyPublicShare.onToggleAllowPublicComments ? (
                      <div className="flex items-center justify-between gap-3">
                        <div className="grid gap-0.5">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                            {t.comments}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t.shareAllowComments}
                          </span>
                        </div>
                        <ToggleSwitch
                          checked={legacyPublicShare.allowPublicComments}
                          disabled={!isOwner || legacyPublicShare.busy}
                          label={t.shareAllowComments}
                          onChange={(next) =>
                            void legacyPublicShare.onToggleAllowPublicComments?.(next)
                          }
                        />
                      </div>
                    ) : null}

                    {legacyPublicShare.onResetUrl && isOwner ? (
                      confirmingLegacyReset ? (
                        <div className="grid gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] p-2.5">
                          <span className="text-xs text-rose-800 dark:text-rose-200">
                            {t.shareBoardResetHint}
                          </span>
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              variant="destructive"
                              size="xs"
                              disabled={legacyPublicShare.busy}
                              onClick={() => {
                                void Promise.resolve(legacyPublicShare.onResetUrl?.()).then(() =>
                                  setConfirmingLegacyReset(false),
                                );
                              }}
                            >
                              {t.shareBoardResetConfirm}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={legacyPublicShare.busy}
                              onClick={() => setConfirmingLegacyReset(false)}
                            >
                              {t.shareBoardResetCancel}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingLegacyReset(true)}
                          className="justify-self-start text-xs font-semibold text-slate-500 underline underline-offset-4 hover:text-rose-600 dark:text-slate-400"
                        >
                          {t.shareBoardReset} · {t.shareBoardResetHint}
                        </button>
                      )
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
