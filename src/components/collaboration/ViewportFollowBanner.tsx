import { Bot, Eye, X } from 'lucide-react';
import { useEffect } from 'react';
import type { CollaboratorPresence } from '@/types/collaboration';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';
import {
  getInitials,
  hexToRgba,
  resolveCollaboratorColor,
} from './collaborationHelpers';

export type FollowedCollaboratorInfo = Pick<
  CollaboratorPresence,
  'userId' | 'displayName' | 'color' | 'avatarUrl' | 'actorType'
>;

export type ViewportFollowBannerProps = {
  /** Active collaborator whose viewport is being followed, or null when idle. */
  followedCollaborator: FollowedCollaboratorInfo | null;
  /** Called when user clicks the exit capsule or presses Escape. */
  onStopFollowing: () => void;
  t: Messages;
  /** Render inside Slot 2 in-flow bar on compact viewports (<1024px) instead of fixed pill. */
  inFlow?: boolean;
  className?: string;
};

export function ViewportFollowBanner({
  followedCollaborator,
  onStopFollowing,
  t,
  inFlow = false,
  className,
}: ViewportFollowBannerProps) {
  useEffect(() => {
    if (!followedCollaborator) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onStopFollowing();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [followedCollaborator, onStopFollowing]);

  if (!followedCollaborator) {
    return null;
  }

  const color = resolveCollaboratorColor(
    followedCollaborator.color,
    followedCollaborator.userId,
  );
  const isAgent = followedCollaborator.actorType === 'mcp_agent';

  if (inFlow) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-slot="viewport-follow-banner"
        data-in-flow="true"
        className={cn(
          'relative z-[50] flex min-h-9 w-full shrink-0 items-center justify-between gap-2 border-b border-[color:var(--line)] px-3 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100',
          className,
        )}
        style={{ backgroundColor: hexToRgba(color, 0.1) }}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Eye size={13} style={{ color }} className="shrink-0" />
          <span className="truncate font-bold">
            {t.collabFollowingBanner(followedCollaborator.displayName)}
          </span>
        </span>
        <button
          type="button"
          onClick={onStopFollowing}
          aria-label={`${t.collabFollowingBanner(followedCollaborator.displayName)} · ${t.collabClickOrEscToExit}`}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[color:var(--line-strong)] bg-white/85 px-2.5 text-[11px] font-bold text-slate-700 dark:bg-slate-900/85 dark:text-slate-200"
        >
          <span>{t.collabStopFollowing}</span>
          <X size={12} />
        </button>
      </div>
    );
  }

  return (
    <>
      {/* Gentle non-blocking viewport perimeter highlight */}
      <div
        aria-hidden="true"
        data-slot="viewport-follow-frame"
        style={{
          boxShadow: `inset 0 0 0 3px ${hexToRgba(color, 0.72)}, inset 0 0 28px ${hexToRgba(color, 0.14)}`,
        }}
        className="pointer-events-none fixed inset-0 z-[50] transition-opacity duration-200 motion-reduce:transition-none"
      />

      {/* Top-center floating glass pill */}
      <div
        role="status"
        aria-live="polite"
        data-slot="viewport-follow-banner"
        className={cn(
          'pointer-events-none fixed left-1/2 top-[72px] z-[50] -translate-x-1/2',
          className,
        )}
      >
        <button
          type="button"
          onClick={onStopFollowing}
          aria-label={`${t.collabFollowingBanner(followedCollaborator.displayName)} · ${t.collabClickOrEscToExit}`}
          className={cn(
            'glass-strong pointer-events-auto inline-flex cursor-pointer items-center gap-2 rounded-full py-1.5 pl-2 pr-3 text-xs font-semibold text-slate-900 transition-transform duration-150',
            'hover:scale-[1.01] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)]',
            'dark:text-slate-100 motion-reduce:transition-none motion-reduce:hover:scale-100',
          )}
          style={{
            borderColor: hexToRgba(color, 0.42),
          }}
        >
          <span
            aria-hidden="true"
            style={{ backgroundColor: color }}
            className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white"
          >
            {followedCollaborator.avatarUrl ? (
              <img
                src={followedCollaborator.avatarUrl}
                alt=""
                className="size-full rounded-full object-cover"
              />
            ) : isAgent ? (
              <Bot size={11} />
            ) : (
              getInitials(followedCollaborator.displayName)
            )}
          </span>

          <Eye size={13} style={{ color }} className="shrink-0" />

          <span className="font-bold">
            {t.collabFollowingBanner(followedCollaborator.displayName)}
          </span>

          <span
            aria-hidden="true"
            className="h-3 w-px bg-[color:var(--line)] dark:bg-white/15"
          />

          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {t.collabClickOrEscToExit}
            <X size={12} />
          </span>
        </button>
      </div>
    </>
  );
}
