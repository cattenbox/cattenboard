/** Apply external scene changes only after the canvas has committed its preview.
 * Always use a later task: pointerup capture precedes Konva/React drag-end.
 */
export function createBoardImageIdleQueue(isBusy: () => boolean) {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending: Array<{ valid: () => boolean; apply: () => void; resolve: (applied: boolean) => void; reject: (reason: unknown) => void }> = [];
  const flush = () => {
    timer = undefined;
    for (let index = pending.length - 1; index >= 0; index--) {
      if (!pending[index].valid()) pending.splice(index, 1)[0].resolve(false);
    }
    if (!isBusy()) {
      while (pending.length && !isBusy()) {
        const task = pending.shift()!;
        try {
          if (task.valid()) { task.apply(); task.resolve(true); }
          else task.resolve(false);
        } catch (error) {
          task.reject(error);
        }
      }
    }
    if (pending.length) timer = setTimeout(flush, 16);
  };
  return {
    run(valid: () => boolean, apply: () => void): Promise<boolean> {
      if (disposed || !valid()) return Promise.resolve(false);
      return new Promise((resolve, reject) => {
        pending.push({ valid, apply, resolve, reject });
        timer ??= setTimeout(flush, 0);
      });
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      for (const task of pending.splice(0)) task.resolve(false);
    },
  };
}

/** Canvas gestures start on canvas elements; inline text editors live in its region.
 * Checking the DOM on each queued tick also handles Escape removing a focused editor
 * without firing focusout. Multiple touch pointers keep the queue paused.
 */
export function observeBoardImageInteractions(doc: Document) {
  const pointers = new Set<number>();
  const down = (event: PointerEvent) => {
    if (event.target instanceof Element && event.target.closest('main[role="region"] canvas')) pointers.add(event.pointerId);
  };
  const up = (event: PointerEvent) => { pointers.delete(event.pointerId); };
  doc.addEventListener('pointerdown', down, true);
  doc.defaultView?.addEventListener('pointerup', up, true);
  doc.defaultView?.addEventListener('pointercancel', up, true);
  return {
    isBusy: () => pointers.size > 0 || Boolean(doc.querySelector('main[role="region"] textarea, main[role="region"] [contenteditable="true"]')),
    dispose() {
      doc.removeEventListener('pointerdown', down, true);
      doc.defaultView?.removeEventListener('pointerup', up, true);
      doc.defaultView?.removeEventListener('pointercancel', up, true);
      pointers.clear();
    },
  };
}
