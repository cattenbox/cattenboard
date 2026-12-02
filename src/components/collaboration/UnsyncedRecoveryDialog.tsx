import { CopyPlus, Download, Loader2, ShieldAlert, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { showToast } from '@/lib/notifications';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';

export type UnsyncedRecoveryReason = 'revoked' | 'downgraded';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.tabIndex !== -1,
  );
}

/**
 * Pure focus-trap helper computing the next element to focus on Tab / Shift+Tab.
 */
export function resolveNextTrappedFocus(
  focusables: readonly HTMLElement[],
  activeElement: Element | null,
  shiftKey: boolean,
): HTMLElement | null {
  if (focusables.length === 0) return null;
  const currentIndex = activeElement ? focusables.indexOf(activeElement as HTMLElement) : -1;
  if (shiftKey) {
    if (currentIndex <= 0) return focusables[focusables.length - 1];
    return focusables[currentIndex - 1];
  }
  if (currentIndex === -1 || currentIndex >= focusables.length - 1) {
    return focusables[0];
  }
  return focusables[currentIndex + 1];
}

export type UnsyncedRecoveryDialogProps = {
  /** Controls dialog visibility. */
  open: boolean;
  /** Whether the user's permission was fully revoked or downgraded to read-only. */
  reason: UnsyncedRecoveryReason;
  /** Name of the board whose local offline changes are being protected. */
  boardName: string;
  /** Optional count of local unsynced changes for reassurance. */
  unsyncedChangeCount?: number;
  /** Exports the local board state (including offline edits) as a JSON backup file. */
  onExportJson: () => void | Promise<void>;
  /** Saves the local board state as a brand-new personal board copy. */
  onSavePersonalCopy: () => void | Promise<void>;
  /** Optional dismiss handler once user has backed up or chosen to close. */
  onClose?: () => void;
  t: Messages;
  className?: string;
};

export function UnsyncedRecoveryDialog({
  open,
  reason,
  boardName,
  unsyncedChangeCount,
  onExportJson,
  onSavePersonalCopy,
  onClose,
  t,
  className,
}: UnsyncedRecoveryDialogProps) {
  const [busyAction, setBusyAction] = useState<'export' | 'copy' | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  // Move focus into dialog on open, mark background inert, trap Tab/Shift+Tab, and restore focus on close.
  useEffect(() => {
    if (!open) return undefined;

    previouslyFocusedRef.current =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const dialogEl = dialogRef.current;
    const focusables = getFocusableElements(dialogEl);
    if (focusables.length > 0) {
      focusables[0].focus();
    } else {
      dialogEl?.focus();
    }

    // Mark sibling elements behind the backdrop inert / aria-hidden so focus cannot escape.
    const hiddenSiblings: Array<{
      el: HTMLElement;
      prevInert: boolean;
      prevAriaHidden: string | null;
    }> = [];
    const backdropEl = backdropRef.current;
    const parent = backdropEl?.parentElement;
    if (parent && backdropEl) {
      for (const child of Array.from(parent.children)) {
        if (child === backdropEl || !(child instanceof HTMLElement)) continue;
        hiddenSiblings.push({
          el: child,
          prevInert: child.inert,
          prevAriaHidden: child.getAttribute('aria-hidden'),
        });
        child.inert = true;
        child.setAttribute('aria-hidden', 'true');
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && busyAction === null && onClose) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'Tab') {
        const currentFocusables = getFocusableElements(dialogRef.current);
        if (currentFocusables.length === 0) {
          event.preventDefault();
          dialogRef.current?.focus();
          return;
        }
        const next = resolveNextTrappedFocus(
          currentFocusables,
          document.activeElement,
          event.shiftKey,
        );
        if (next) {
          event.preventDefault();
          next.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      for (const entry of hiddenSiblings) {
        entry.el.inert = entry.prevInert;
        if (entry.prevAriaHidden === null) {
          entry.el.removeAttribute('aria-hidden');
        } else {
          entry.el.setAttribute('aria-hidden', entry.prevAriaHidden);
        }
      }
      const prev = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (prev && typeof prev.focus === 'function') {
        prev.focus();
      }
    };
  }, [open, onClose, busyAction]);

  if (!open) {
    return null;
  }

  const handleExport = async () => {
    setErrorText(null);
    setBusyAction('export');
    try {
      await onExportJson();
      showToast(t.collabRecoveryExportSuccess, 'success');
    } catch {
      setErrorText(t.collabRecoveryActionFailed);
      showToast(t.collabRecoveryActionFailed, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveCopy = async () => {
    setErrorText(null);
    setBusyAction('copy');
    try {
      await onSavePersonalCopy();
      showToast(t.collabRecoveryCopySuccess, 'success');
    } catch {
      setErrorText(t.collabRecoveryActionFailed);
      showToast(t.collabRecoveryActionFailed, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const description =
    reason === 'revoked'
      ? t.collabRecoveryDescriptionRevoked
      : t.collabRecoveryDescriptionDowngraded;

  return (
    <div
      ref={backdropRef}
      role="presentation"
      data-slot="unsynced-recovery-backdrop"
      onMouseDown={() => {
        if (busyAction === null) onClose?.();
      }}
      className="fixed inset-0 z-[140] grid place-items-center bg-slate-950/40 p-5 backdrop-blur-sm"
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        data-slot="unsynced-recovery-dialog"
        data-reason={reason}
        onMouseDown={(event) => event.stopPropagation()}
        className={cn(
          'glass-strong grid w-[min(480px,calc(100vw-32px))] gap-4 rounded-xl p-5 text-left',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-xl border border-amber-500/30 bg-amber-500/12 text-amber-600 dark:border-amber-400/30 dark:bg-amber-500/20 dark:text-amber-300"
            >
              <ShieldAlert size={20} />
            </span>
            <div className="grid gap-1">
              <h2
                id={titleId}
                className="m-0 text-base font-extrabold leading-snug text-slate-950 dark:text-slate-50"
              >
                {t.collabRecoveryTitle}
              </h2>
              <p className="m-0 text-xs font-bold text-slate-500 dark:text-slate-400">
                {boardName}
              </p>
            </div>
          </div>

          {onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t.close}
              disabled={busyAction !== null}
              onClick={onClose}
            >
              <X size={16} />
            </Button>
          ) : null}
        </div>

        <p
          id={descriptionId}
          className="m-0 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
        >
          {description}
        </p>

        {typeof unsyncedChangeCount === 'number' && unsyncedChangeCount > 0 ? (
          <div
            data-slot="unsynced-change-count"
            className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-xs font-bold text-amber-800 dark:border-amber-400/25 dark:text-amber-200"
          >
            <span>{t.collabRecoveryUnsyncedCount(unsyncedChangeCount)}</span>
          </div>
        ) : null}

        {errorText ? (
          <p
            role="alert"
            className="m-0 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
          >
            {errorText}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busyAction !== null}
              onClick={onClose}
            >
              {t.collabRecoveryDismiss}
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="recovery-export-json-button"
            disabled={busyAction !== null}
            onClick={() => void handleExport()}
          >
            {busyAction === 'export' ? (
              <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
            ) : (
              <Download size={14} />
            )}
            {t.collabRecoveryExportJson}
          </Button>

          <Button
            type="button"
            variant="default"
            size="sm"
            data-slot="recovery-save-copy-button"
            disabled={busyAction !== null}
            onClick={() => void handleSaveCopy()}
          >
            {busyAction === 'copy' ? (
              <>
                <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
                {t.collabRecoverySavingCopy}
              </>
            ) : (
              <>
                <CopyPlus size={14} />
                {t.collabRecoverySaveCopy}
              </>
            )}
          </Button>
        </div>
      </section>
    </div>
  );
}
