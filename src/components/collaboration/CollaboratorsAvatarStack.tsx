import { Bot, Check, Eye, Users } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { CollaboratorPresence } from '@/types/collaboration';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import {
  getBoardRoleLabel,
  getInitials,
  getRoleBadgeClassName,
  hexToRgba,
  resolveCollaboratorColor,
} from './collaborationHelpers';

export type CollaboratorsAvatarStackProps = {
  /** Online collaborators currently connected to the board room. */
  collaborators: readonly CollaboratorPresence[];
  /** Current local user ID so "You" is labeled and excluded from follow actions. */
  currentUserId?: string | null;
  /** User ID currently being followed in viewport-follow mode, if any. */
  followingUserId?: string | null;
  /** Maximum overlapping avatar circles rendered before collapsing into `+N`. Defaults to 4. */
  maxVisible?: number;
  /** Triggered when clicking another online collaborator row to toggle viewport follow. */
  onToggleFollow: (collaboratorId: string) => void;
  /** Controlled open state for deterministic rendering/tests; defaults to internal state. */
  defaultOpen?: boolean;
  t: Messages;
  className?: string;
};

export type CollaboratorsPopoverListProps = {
  collaborators: readonly CollaboratorPresence[];
  currentUserId?: string | null;
  followingUserId?: string | null;
  onToggleFollow: (collaboratorId: string) => void;
  popoverId: string;
  t: Messages;
  portalStyle?: CSSProperties;
  popoverRef?: React.RefObject<HTMLDivElement | null>;
};

export function CollaboratorsPopoverList({
  collaborators,
  currentUserId = null,
  followingUserId = null,
  onToggleFollow,
  popoverId,
  t,
  portalStyle,
  popoverRef,
}: CollaboratorsPopoverListProps) {
  return (
    <div
      ref={popoverRef}
      id={popoverId}
      role="dialog"
      aria-label={t.collabOnlineCollaborators}
      data-slot="collaborators-popover"
      style={portalStyle}
      className={cn(
        'glass-strong z-[120] w-72 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl p-2 text-left',
        portalStyle ? 'fixed' : 'absolute right-0 top-[calc(100%+8px)]',
      )}
    >
      <div className="flex items-center justify-between border-b border-[color:var(--line)] px-2.5 py-2 dark:border-white/10">
        <div className="flex items-center gap-1.5">
          <Users size={14} className="text-slate-500 dark:text-slate-400" />
          <span className="text-xs font-extrabold tracking-wide text-slate-900 dark:text-slate-100">
            {t.collabOnlineCollaborators}
          </span>
        </div>
        <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
          {t.collabOnlineCount(collaborators.length)}
        </span>
      </div>

      <ul role="list" className="m-0 grid max-h-72 list-none gap-1 overflow-y-auto p-1">
        {collaborators.map((member) => {
          const color = resolveCollaboratorColor(member.color, member.userId);
          const isSelf = currentUserId !== null && member.userId === currentUserId;
          const isFollowing = followingUserId !== null && followingUserId === member.userId;
          const isAgent = member.actorType === 'mcp_agent';
          const isOverflowSpectator = member.seatMode === 'readonly_overflow';

          const rowContent = (
            <>
              <span
                style={{
                  boxShadow: `0 0 0 2px ${color}`,
                  backgroundColor: member.avatarUrl ? undefined : color,
                }}
                className="relative grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-bold text-white"
              >
                {member.avatarUrl ? (
                  <img
                    src={member.avatarUrl}
                    alt=""
                    className="size-full rounded-full object-cover"
                  />
                ) : isAgent ? (
                  <Bot size={13} />
                ) : (
                  getInitials(member.displayName)
                )}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-white dark:ring-slate-900',
                    isAgent ? 'bg-violet-500' : 'bg-emerald-500',
                  )}
                />
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    {member.displayName}
                  </span>
                  {isSelf ? (
                    <span className="shrink-0 rounded-full bg-slate-900/8 px-1.5 py-0.2 text-[10px] font-bold text-slate-600 dark:bg-white/12 dark:text-slate-300">
                      {t.collabYouBadge}
                    </span>
                  ) : null}
                </div>

                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-1.5 py-0.2 text-[10px] font-bold leading-4',
                      getRoleBadgeClassName(member.role),
                    )}
                  >
                    {getBoardRoleLabel(member.role, t)}
                  </span>
                  {isAgent ? (
                    <span
                      data-slot="ai-agent-badge"
                      className="inline-flex items-center gap-0.5 rounded-full border border-violet-500/25 bg-violet-500/12 px-1.5 py-0.2 text-[10px] font-bold leading-4 text-violet-700 dark:border-violet-400/30 dark:bg-violet-500/20 dark:text-violet-200"
                    >
                      <Bot size={10} />
                      {t.collabAiAgentBadge}
                    </span>
                  ) : null}
                  {isOverflowSpectator ? (
                    <span className="inline-flex items-center rounded-full border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.2 text-[10px] font-bold leading-4 text-amber-800 dark:text-amber-300">
                      {t.collabReadonlySpectatorTag}
                    </span>
                  ) : null}
                </div>
              </div>

              {!isSelf ? (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold transition-colors',
                    isFollowing
                      ? 'text-white'
                      : 'bg-slate-900/6 text-slate-600 group-hover/row:bg-[rgba(var(--theme-rgb),0.10)] group-hover/row:text-[color:var(--theme)] dark:bg-white/10 dark:text-slate-300',
                  )}
                  style={isFollowing ? { backgroundColor: color } : undefined}
                >
                  {isFollowing ? <Check size={11} /> : <Eye size={11} />}
                  {isFollowing ? t.collabFollowingBadge : t.collabFollowAction}
                </span>
              ) : null}
            </>
          );

          return (
            <li key={member.userId}>
              {isSelf ? (
                <div
                  data-slot="collaborator-row"
                  data-user-id={member.userId}
                  className="flex items-center gap-2.5 rounded-lg px-2 py-1.5"
                >
                  {rowContent}
                </div>
              ) : (
                <button
                  type="button"
                  data-slot="collaborator-row"
                  data-user-id={member.userId}
                  aria-pressed={isFollowing}
                  aria-label={
                    isFollowing
                      ? `${t.collabStopFollowing}: ${member.displayName}`
                      : `${t.collabFollowAction}: ${member.displayName}`
                  }
                  onClick={() => onToggleFollow(member.userId)}
                  style={
                    isFollowing
                      ? { backgroundColor: hexToRgba(color, 0.12) }
                      : undefined
                  }
                  className={cn(
                    'group/row flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors',
                    'hover:bg-slate-900/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--theme)] dark:hover:bg-white/8',
                  )}
                >
                  {rowContent}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CollaboratorsAvatarStack({
  collaborators,
  currentUserId = null,
  followingUserId = null,
  maxVisible = 4,
  onToggleFollow,
  defaultOpen = false,
  t,
  className,
}: CollaboratorsAvatarStackProps) {
  const [open, setOpen] = useState(defaultOpen);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [portalStyle, setPortalStyle] = useState<CSSProperties | undefined>(undefined);
  const viewport = useWorkspaceViewport();
  const popoverId = useId();

  // Deduplicate by userId (preferring active human/agent entry with latest activity) and keep deterministic order
  const uniqueCollaborators = useMemo(() => {
    const byUser = new Map<string, CollaboratorPresence>();
    for (const item of collaborators) {
      const existing = byUser.get(item.userId);
      if (!existing || (item.lastActiveAt ?? 0) >= (existing.lastActiveAt ?? 0)) {
        byUser.set(item.userId, item);
      }
    }
    return Array.from(byUser.values());
  }, [collaborators]);

  const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    if (!open || typeof window === 'undefined') return undefined;

    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const popoverWidth = Math.min(288, Math.max(220, window.innerWidth - 24));
      const left = Math.min(
        Math.max(12, rect.right - popoverWidth),
        Math.max(12, window.innerWidth - popoverWidth - 12),
      );
      const top = Math.min(rect.bottom + 8, Math.max(12, window.innerHeight - 160));
      setPortalStyle({ left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${Math.round(popoverWidth)}px` });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition, { passive: true });
    window.addEventListener('scroll', updatePosition, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (uniqueCollaborators.length === 0) {
    return null;
  }

  const safeLimit = Math.max(1, maxVisible);
  const visible = uniqueCollaborators.slice(0, safeLimit);
  const overflowCount = Math.max(0, uniqueCollaborators.length - visible.length);

  return (
    <div
      ref={containerRef}
      data-slot="collaborators-avatar-stack"
      className={cn('relative inline-flex items-center', className)}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label={`${t.collabOnlineCollaborators}: ${t.collabOnlineCount(uniqueCollaborators.length)}`}
        title={t.collabOnlineCount(uniqueCollaborators.length)}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'group inline-flex cursor-pointer items-center rounded-full border border-[color:var(--line)] bg-white/75 px-1.5 py-0.5 transition-all duration-150',
          viewport.isTouch ? 'min-h-11 min-w-11 justify-center px-2' : 'h-8',
          'hover:border-[rgba(var(--theme-rgb),0.36)] hover:bg-white focus-visible:border-[color:var(--theme)] focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)]',
          'dark:border-white/12 dark:bg-slate-900/75 dark:hover:bg-slate-900 motion-reduce:transition-none',
        )}
      >
        <span className="flex items-center -space-x-2">
          {visible.map((member) => {
            const color = resolveCollaboratorColor(member.color, member.userId);
            const isFollowing = followingUserId !== null && followingUserId === member.userId;
            const isAgent = member.actorType === 'mcp_agent';
            return (
              <span
                key={member.userId}
                data-slot="collaborator-avatar"
                data-user-id={member.userId}
                style={{
                  boxShadow: `0 0 0 2px ${color}`,
                  backgroundColor: member.avatarUrl ? undefined : color,
                }}
                className={cn(
                  'relative grid size-6 shrink-0 place-items-center overflow-visible rounded-full text-[10px] font-bold text-white transition-transform duration-150 group-hover:translate-y-[-1px] motion-reduce:transition-none',
                  isFollowing && 'z-10 scale-105',
                )}
              >
                {member.avatarUrl ? (
                  <img
                    src={member.avatarUrl}
                    alt={member.displayName}
                    className="size-full rounded-full object-cover"
                  />
                ) : (
                  <span aria-hidden="true" className="leading-none tracking-tight">
                    {isAgent ? <Bot size={12} /> : getInitials(member.displayName)}
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-white dark:ring-slate-950',
                    isAgent ? 'bg-violet-500' : 'bg-emerald-500',
                  )}
                />
              </span>
            );
          })}
        </span>

        {overflowCount > 0 ? (
          <span
            data-slot="collaborator-overflow-pill"
            aria-label={t.collabMoreCollaborators(overflowCount)}
            className="ml-1.5 inline-flex h-5 items-center rounded-full bg-slate-900/8 px-1.5 text-[11px] font-bold text-slate-700 dark:bg-white/12 dark:text-slate-200"
          >
            +{overflowCount}
          </span>
        ) : null}
      </button>

      {open
        ? typeof document !== 'undefined' && document.body
          ? createPortal(
              <CollaboratorsPopoverList
                popoverRef={popoverRef}
                portalStyle={portalStyle ?? { right: '12px', top: '60px' }}
                collaborators={uniqueCollaborators}
                currentUserId={currentUserId}
                followingUserId={followingUserId}
                onToggleFollow={onToggleFollow}
                popoverId={popoverId}
                t={t}
              />,
              document.body,
            )
          : (
            <CollaboratorsPopoverList
              collaborators={uniqueCollaborators}
              currentUserId={currentUserId}
              followingUserId={followingUserId}
              onToggleFollow={onToggleFollow}
              popoverId={popoverId}
              t={t}
            />
          )
        : null}
    </div>
  );
}
