import type { Tool } from '@/types';

/** Single-key tool shortcuts, shown in the toolbar tooltips. */
export const TOOL_SHORTCUTS: Record<Tool, string> = {
  select: 'V',
  hand: 'H',
  pen: 'P',
  rectangle: 'R',
  ellipse: 'O',
  sticky: 'S',
  text: 'T',
  connector: 'L',
};

const TOOL_BY_KEY = new Map<string, Tool>(
  (Object.entries(TOOL_SHORTCUTS) as Array<[Tool, string]>).map(([tool, key]) => [key.toLowerCase(), tool]),
);

export function toolForKey(key: string): Tool | undefined {
  return TOOL_BY_KEY.get(key.toLowerCase());
}

/** Toggles "keep the current tool after drawing". */
export const TOOL_LOCK_SHORTCUT = 'Q';

export type CanvasCommand =
  | 'undo'
  | 'redo'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'duplicate'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'zoomToFit'
  | 'zoomToSelection';

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'> & { code?: string };

/** Maps key combinations to canvas commands. */
export function commandForKey(event: KeyLike): CanvasCommand | undefined {
  if (event.altKey) return undefined;

  if (!(event.metaKey || event.ctrlKey)) {
    // Shift+1 / Shift+2 type "!" / "@" (or something else entirely on other
    // layouts), so these go by physical key.
    if (event.shiftKey && event.code === 'Digit1') return 'zoomToFit';
    if (event.shiftKey && event.code === 'Digit2') return 'zoomToSelection';
    return undefined;
  }

  const key = event.key.toLowerCase();
  // Cmd/Ctrl "+" needs Shift on most layouts, so zoom ignores it.
  if (key === '=' || key === '+') return 'zoomIn';
  if (key === '-' || key === '_') return 'zoomOut';
  if (key === '0') return 'zoomReset';

  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (event.shiftKey) return undefined;
  if (key === 'y') return 'redo';
  if (key === 'c') return 'copy';
  if (key === 'x') return 'cut';
  if (key === 'v') return 'paste';
  if (key === 'd') return 'duplicate';
  return undefined;
}
