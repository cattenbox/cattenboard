import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

export type DismissReason = 'escape' | 'outside';

/** Calls onDismiss on Escape or on a pointer press outside `ref` while `open`. */
export function useDismiss(open: boolean, onDismiss: (reason: DismissReason) => void, ref: RefObject<HTMLElement | null>) {
  const onDismissRef = useRef(onDismiss);

  useLayoutEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      onDismissRef.current('outside');
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismissRef.current('escape');
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, ref]);
}
