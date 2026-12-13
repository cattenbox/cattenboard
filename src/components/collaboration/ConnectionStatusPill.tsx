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
  pending?: boolean;
  compact?: boolean;
  t: Messages;
  className?: string;
};

export function ConnectionStatusPill({
  status,
  showSyncedFlash = false,
  pending = false,
  compact = false,
  t,
  className,
}: ConnectionStatusPillProps) {
  if (status === 'connected' && !pending && !showSyncedFlash) return null;
  const state = status === 'connected' ? (pending ? 'syncing' : 'synced') : status;
  const label = {
    syncing: t.collabStatusSyncing,
    synced: t.collabStatusSynced,
    connecting: t.collabStatusConnecting,
    reconnecting: t.collabStatusReconnecting,
    offline: t.collabStatusOffline,
  }[state];
  const warning = state === 'offline' || state === 'reconnecting';
  const Icon = state === 'offline' ? WifiOff : state === 'synced' ? CheckCircle2 : Loader2;

  return (
    <div
      role="status"
      aria-live={warning ? 'assertive' : 'polite'}
      title={label}
      data-slot="connection-status-pill"
      data-status={state}
      className={cn(
        'glass-subtle inline-flex shrink-0 items-center gap-1.5 rounded-full border text-xs font-semibold',
        compact ? 'size-7 justify-center' : 'max-w-[min(380px,32vw)] px-3 py-1',
        warning
          ? 'border-amber-500/40 bg-amber-50/90 text-amber-950 dark:bg-amber-950/85 dark:text-amber-100'
          : state === 'synced'
            ? 'border-teal-500/35 bg-teal-50/90 text-teal-800 dark:bg-teal-950/85 dark:text-teal-200'
            : 'border-[color:var(--line)] text-[color:var(--ink)]',
        className,
      )}
    >
      <Icon size={14} className={cn('shrink-0', Icon === Loader2 && 'animate-spin motion-reduce:animate-none')} />
      <span className={compact ? 'sr-only' : 'truncate'}>{label}</span>
    </div>
  );
}
