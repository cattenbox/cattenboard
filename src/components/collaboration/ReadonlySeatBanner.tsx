import { Eye, Loader2, MessageSquare, Sparkles, UserCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  FREE_CONCURRENT_EDITOR_LIMIT,
  type BoardRole,
  type EffectiveMode,
} from '@/types/collaboration';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';

export type ReadonlySeatBannerProps = {
  /** User's assigned RBAC role on the board. */
  role: BoardRole;
  /** Effective runtime mode from the collaboration room (`edit`, `readonly_overflow`, `comment`, `view`). */
  effectiveMode: EffectiveMode;
  /** True when the server signaled `seat_available` and the overflowing editor can claim a seat. */
  canClaimSeat?: boolean;
  /** Loading state while a `claim_edit_seat` handshake is in flight. */
  claimingSeat?: boolean;
  /** Concurrent editor seat cap for display (defaults to Free tier cap of 3). */
  seatLimit?: number | null;
  /** Opens the existing BillingModal to upgrade to Premium. */
  onUpgradePremium?: () => void;
  /** Sends `claim_edit_seat` control frame to transition from spectator into editing. */
  onClaimEditSeat?: () => void | Promise<void>;
  t: Messages;
  /** Render compact full-width in-flow bar for Slot 2 (<1024px). */
  inFlow?: boolean;
  className?: string;
};

export function ReadonlySeatBanner({
  role,
  effectiveMode,
  canClaimSeat = false,
  claimingSeat = false,
  seatLimit = FREE_CONCURRENT_EDITOR_LIMIT,
  onUpgradePremium,
  onClaimEditSeat,
  t,
  inFlow = false,
  className,
}: ReadonlySeatBannerProps) {
  if (effectiveMode === 'edit') {
    return null;
  }

  if (inFlow) {
    const isOverflow = effectiveMode === 'readonly_overflow';
    const isCommenter = effectiveMode === 'comment' || role === 'commenter';
    const displayLimit = seatLimit ?? FREE_CONCURRENT_EDITOR_LIMIT;
    const toneClass = isOverflow
      ? canClaimSeat
        ? 'bg-emerald-500/12 text-emerald-900 dark:text-emerald-200'
        : 'bg-amber-500/12 text-amber-900 dark:text-amber-200'
      : 'bg-slate-900/5 text-slate-700 dark:bg-white/8 dark:text-slate-200';
    return (
      <div
        role="status"
        aria-live="polite"
        data-slot="readonly-seat-banner"
        data-in-flow="true"
        data-mode={
          isOverflow ? (canClaimSeat ? 'seat-available' : 'readonly-overflow') : isCommenter ? 'commenter' : 'viewer'
        }
        className={cn(
          'relative z-[50] flex min-h-9 w-full shrink-0 items-center justify-between gap-2 border-b border-[color:var(--line)] px-3 py-1 text-xs font-semibold',
          toneClass,
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {isOverflow ? (
            canClaimSeat ? (
              <UserCheck size={14} className="shrink-0 text-emerald-600 dark:text-emerald-300" />
            ) : (
              <Users size={14} className="shrink-0 text-amber-600 dark:text-amber-300" />
            )
          ) : isCommenter ? (
            <MessageSquare size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
          ) : (
            <Eye size={13} className="shrink-0 text-slate-500 dark:text-slate-400" />
          )}
          <span className="truncate">
            {isOverflow
              ? canClaimSeat
                ? t.collabSeatAvailableBanner
                : t.collabOverflowBannerTitle(displayLimit)
              : isCommenter
                ? t.collabRoleCommenterNotice
                : t.collabRoleViewerNotice}
          </span>
        </span>
        {isOverflow && canClaimSeat && onClaimEditSeat ? (
          <Button
            type="button"
            size="xs"
            disabled={claimingSeat}
            onClick={() => void onClaimEditSeat()}
            data-slot="claim-edit-seat-button"
            className="h-7 shrink-0 rounded-full bg-emerald-600 px-2.5 text-[11px] text-white"
          >
            {claimingSeat ? t.collabClaimingSeat : t.collabClaimEditSeat}
          </Button>
        ) : isOverflow && !canClaimSeat && onUpgradePremium ? (
          <Button
            type="button"
            size="xs"
            onClick={onUpgradePremium}
            data-slot="upgrade-premium-seat-button"
            className="h-7 shrink-0 rounded-full px-2.5 text-[11px]"
          >
            <Sparkles size={11} />
            {t.collabUpgradePremiumUnlock}
          </Button>
        ) : null}
      </div>
    );
  }

  // Free tier concurrent editor overflow -> either green seat-available CTA or gentle amber spectator banner
  if (effectiveMode === 'readonly_overflow') {
    if (canClaimSeat) {
      return (
        <div
          role="status"
          aria-live="polite"
          data-slot="readonly-seat-banner"
          data-mode="seat-available"
          className={cn(
            'glass-strong inline-flex max-w-[min(680px,calc(100vw-32px))] flex-wrap items-center justify-center gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-50/92 px-3.5 py-2 text-xs font-semibold text-emerald-950',
            'dark:border-emerald-400/35 dark:bg-emerald-950/88 dark:text-emerald-100',
            className,
          )}
        >
          <span className="inline-flex items-center gap-1.5 font-bold">
            <UserCheck size={15} className="shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span>{t.collabSeatAvailableBanner}</span>
          </span>
          {onClaimEditSeat ? (
            <Button
              type="button"
              size="xs"
              disabled={claimingSeat}
              onClick={() => void onClaimEditSeat()}
              data-slot="claim-edit-seat-button"
              className="rounded-full bg-emerald-600 px-3 text-white shadow-none hover:bg-emerald-700 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
            >
              {claimingSeat ? (
                <>
                  <Loader2 size={12} className="animate-spin motion-reduce:animate-none" />
                  {t.collabClaimingSeat}
                </>
              ) : (
                t.collabClaimEditSeat
              )}
            </Button>
          ) : null}
        </div>
      );
    }

    const displayLimit = seatLimit ?? FREE_CONCURRENT_EDITOR_LIMIT;

    return (
      <div
        role="status"
        aria-live="polite"
        data-slot="readonly-seat-banner"
        data-mode="readonly-overflow"
        className={cn(
          'glass-strong inline-flex max-w-[min(780px,calc(100vw-32px))] flex-wrap items-center justify-center gap-2.5 rounded-xl border border-amber-500/38 bg-amber-50/92 px-3.5 py-2 text-xs font-semibold text-amber-950',
          'dark:border-amber-400/35 dark:bg-amber-950/88 dark:text-amber-100',
          className,
        )}
      >
        <span className="inline-flex items-center gap-1.5 leading-snug">
          <Users size={15} className="shrink-0 text-amber-600 dark:text-amber-300" />
          <span>{t.collabOverflowBannerTitle(displayLimit)}</span>
        </span>
        {onUpgradePremium ? (
          <Button
            type="button"
            size="xs"
            onClick={onUpgradePremium}
            data-slot="upgrade-premium-seat-button"
            className="rounded-full px-3"
          >
            <Sparkles size={12} />
            {t.collabUpgradePremiumUnlock}
          </Button>
        ) : null}
      </div>
    );
  }

  // Native Commenter or Viewer identity pill
  const isCommenter = effectiveMode === 'comment' || role === 'commenter';

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="readonly-seat-banner"
      data-mode={isCommenter ? 'commenter' : 'viewer'}
      className={cn(
        'glass-subtle inline-flex items-center gap-1.5 rounded-full border border-[color:var(--line)] px-3 py-1 text-xs font-bold text-slate-700',
        'dark:border-white/14 dark:text-slate-200',
        className,
      )}
    >
      {isCommenter ? (
        <MessageSquare size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
      ) : (
        <Eye size={13} className="shrink-0 text-slate-500 dark:text-slate-400" />
      )}
      <span>{isCommenter ? t.collabRoleCommenterNotice : t.collabRoleViewerNotice}</span>
    </div>
  );
}
