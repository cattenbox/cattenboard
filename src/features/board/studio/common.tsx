import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { useAppContext } from '@/AppContext';
import type { BoardShape } from '@/types';
import { showToast } from '@/lib/notifications';

export const StudioFeedback = createContext<(message: string) => void>(() => {});

export function useStudio() {
  const feedback = useContext(StudioFeedback);
  const ctx = useAppContext();
  const t = (zh: string, en: string) => (ctx.language === 'zh' ? zh : en);
  const readOnly = ctx.collabReadOnly || ctx.draftReviewOpen;
  function save(next: BoardShape[], message?: string) {
    if (readOnly) return false;
    // Never replace a peer's new objects with an out-of-date render.
    if (ctx.collaborationStore.getShapes() !== ctx.shapes) {
      showToast(t('白板刚刚更新，请重试。', 'Board changed. Please retry.'), 'info');
      return false;
    }
    ctx.onShapesChange(next);
    if (message) feedback(message);
    return true;
  }
  return { ...ctx, translate: t, readOnly, save };
}

// Native modal stacking keeps focus, paste and pointer events off the live canvas.
export function Layer({
  close,
  keys,
  children,
  small = false,
  label,
}: {
  close: () => void;
  keys?: (event: KeyboardEvent<HTMLDialogElement>) => void;
  children: ReactNode;
  small?: boolean;
  label: string;
}) {
  const [ready, setReady] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    setReady(true);
    const field = dialog.querySelector<HTMLInputElement>('input[type=text]');
    field?.focus();
    field?.select();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={'wb-studio ' + (small ? 'wb-modal' : 'wb-workspace')}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
          return;
        }
        keys?.(e);
      }}
      onPaste={(e) => e.stopPropagation()}
      onCopy={(e) => e.stopPropagation()}
      onCut={(e) => e.stopPropagation()}
    >
      {(small || ready) && children}
    </dialog>
  );
}

export function Prompt({
  title,
  accept,
  close,
  submit,
  children,
  disabled = false,
}: {
  title: string;
  accept?: string;
  close: () => void;
  submit?: (data: FormData) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  const { translate: t } = useStudio();
  return (
    <Layer label={title} small close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled) submit?.(new FormData(e.currentTarget));
        }}
      >
        <header>
          <strong>{title}</strong>
          <button type="button" aria-label={t('关闭', 'Close')} onClick={close}>
            <X size={17} />
          </button>
        </header>
        <div className="wb-inputs">{children}</div>
        <footer>
          <button type="button" onClick={close}>
            {accept ? t('取消', 'Cancel') : t('关闭', 'Close')}
          </button>
          {accept && (
            <button className="wb-primary" type="submit" disabled={disabled}>
              {accept}
            </button>
          )}
        </footer>
      </form>
    </Layer>
  );
}

export function Field({
  value = '',
  name,
  label,
  required = false,
}: {
  value?: string;
  name: string;
  label: string;
  required?: boolean;
}) {
  return (
    <input
      type="text"
      aria-label={label}
      name={name}
      defaultValue={value}
      placeholder={label}
      maxLength={Math.max(500, value.length)}
      required={required}
      pattern={required ? '.*\\S.*' : undefined}
    />
  );
}
export const value = (data: FormData, key: string) => String(data.get(key) ?? '').trim();
