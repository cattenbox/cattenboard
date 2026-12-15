import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import './document-dialog.css';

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
      role="dialog"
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
