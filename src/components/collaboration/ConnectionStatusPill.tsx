import { CheckCircle2, Loader2, WifiOff } from 'lucide-react';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';

export type CollaborationConnectionStatus =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'offline';

export type ConnectionStatusPillProps = {
  /** Current real-time collaboration connection status. */
  status: CollaborationConnectionStatus;
  /** The provider controls this flash after replay and write confirmation. */
  showSyncedFlash?: boolean;
  t: Messages;
  className?: string;
};

export function ConnectionStatusPill({
  status,
  showSyncedFlash = false,
  t,
  className,
}: ConnectionStatusPillProps) {
  if (status === 'connected') {
    if (!showSyncedFlash) return null;
    return (
      <div
        role="status"
        aria-live="polite"
        data-slot="connection-status-pill"
        data-status="synced"
        className={cn(
          'glass-subtle inline-flex items-center gap-1.5 rounded-full border border-teal-500/35 bg-teal-50/90 px-3 py-1 text-xs font-bold text-teal-800 transition-opacity duration-200',
          'dark:border-teal-400/35 dark:bg-teal-950/85 dark:text-teal-200 motion-reduce:transition-none',
          className,
        )}
      >
        <CheckCircle2 size={14} className="shrink-0 text-teal-600 dark:text-teal-300" />
        <span>{t.collabStatusSynced}</span>
      </div>
    );
  }

  if (status === 'connecting') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-slot="connection-status-pill"
        data-status="connecting"
        className={cn(
          'glass-subtle inline-flex items-center gap-1.5 rounded-full border border-[color:var(--line)] px-3 py-1 text-xs font-semibold text-slate-700',
          'dark:border-white/14 dark:text-slate-200',
          className,
        )}
      >
        <Loader2 size={13} className="shrink-0 animate-spin text-[color:var(--theme)] motion-reduce:animate-none" />
        <span>{t.collabStatusConnecting}</span>
      </div>
    );
  }

  const isOffline = status === 'offline';

  return (
    <div
      role="status"
      aria-live="assertive"
      data-slot="connection-status-pill"
      data-status={status}
      className={cn(
        'glass-subtle inline-flex max-w-[min(460px,calc(100vw-32px))] items-center gap-2 rounded-full border border-amber-500/40 bg-amber-50/92 px-3 py-1.5 text-xs font-semibold text-amber-950',
        'dark:border-amber-400/35 dark:bg-amber-950/88 dark:text-amber-100',
        className,
      )}
    >
      {isOffline ? (
        <WifiOff size={14} className="shrink-0 text-amber-600 dark:text-amber-300" />
      ) : (
        <Loader2 size={14} className="shrink-0 animate-spin text-amber-600 dark:text-amber-300 motion-reduce:animate-none" />
      )}
      <span className="truncate">
        {isOffline ? t.collabStatusOffline : t.collabStatusReconnecting}
      </span>
    </div>
  );
}
