import type { Tool } from '@/types';

/** Single-key tool shortcuts, shown in the toolbar tooltips. */
export const TOOL_SHORTCUTS: Record<Tool, string> = {
  select: 'V',
  marquee: 'M',
  hand: 'H',
  frame: 'F',
  pen: 'P',
  rectangle: 'R',
  ellipse: 'O',
  diamond: 'D',
  sticky: 'S',
  text: 'T',
  connector: 'L',
  line: 'N',
  eraser: 'E',
};

const TOOL_BY_KEY = new Map<string, Tool>(
  (Object.entries(TOOL_SHORTCUTS) as Array<[Tool, string]>).map(([tool, key]) => [key.toLowerCase(), tool]),
);

export function toolForKey(key: string): Tool | undefined {
  return TOOL_BY_KEY.get(key.toLowerCase());
}

/** Toggles "keep the current tool after drawing". */
export const TOOL_LOCK_SHORTCUT = 'Q';

/** Commands that act on the board or the selection; run from keys, the context menu and the style panel. */
export type BoardCommand =
  | 'copy'
  | 'cut'
  | 'paste'
  | 'duplicate'
  | 'delete'
  | 'selectAll'
  | 'bringToFront'
  | 'sendToBack'
  | 'bringForward'
  | 'sendBackward'
  | 'group'
  | 'ungroup'
  | 'frameSelection'
  | 'lock'
  | 'unlock'
  | 'toggleLock'
  | 'alignLeft'
  | 'alignCenterX'
  | 'alignRight'
  | 'alignTop'
  | 'alignCenterY'
  | 'alignBottom'
  | 'distributeHorizontal'
  | 'distributeVertical'
  | 'addLinkedNodeUp'
  | 'addLinkedNodeDown'
  | 'addLinkedNodeLeft'
  | 'addLinkedNodeRight';

export type ViewCommand = 'zoomIn' | 'zoomOut' | 'zoomReset' | 'zoomToFit' | 'zoomToSelection';

export type CanvasCommand = 'undo' | 'redo' | ViewCommand | BoardCommand;

const VIEW_COMMANDS: ReadonlySet<string> = new Set(['zoomIn', 'zoomOut', 'zoomReset', 'zoomToFit', 'zoomToSelection']);

export function isViewCommand(command: CanvasCommand): command is ViewCommand {
  return VIEW_COMMANDS.has(command);
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'> & { code?: string };

/** Maps key combinations to canvas commands. */
export function commandForKey(event: KeyLike): CanvasCommand | undefined {
  if (event.altKey) return undefined;

  if (!(event.metaKey || event.ctrlKey)) {
    // Shift+1 / Shift+2 type "!" / "@" (or something else entirely on other
    // layouts), so these go by physical key.
    if (event.shiftKey && event.code === 'Digit1') return 'zoomToFit';
    if (event.shiftKey && event.code === 'Digit2') return 'zoomToSelection';
    if (event.shiftKey && event.key.toLowerCase() === 'f') return 'frameSelection';
    return undefined;
  }

  const key = event.key.toLowerCase();
  // Cmd/Ctrl "+" needs Shift on most layouts, so zoom ignores it.
  if (key === '=' || key === '+') return 'zoomIn';
  if (key === '-' || key === '_') return 'zoomOut';
  if (key === '0') return 'zoomReset';

  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';

  // Stacking order. Shift turns "[" / "]" into "{" / "}", hence the physical key.
  if (event.code === 'BracketRight' || key === ']') return event.shiftKey ? 'bringToFront' : 'bringForward';
  if (event.code === 'BracketLeft' || key === '[') return event.shiftKey ? 'sendToBack' : 'sendBackward';
  if (key === 'g') return event.shiftKey ? 'ungroup' : 'group';
  if (key === 'l' && event.shiftKey) return 'toggleLock';

  if (event.shiftKey) return undefined;
  if (key === 'arrowup') return 'addLinkedNodeUp';
  if (key === 'arrowdown') return 'addLinkedNodeDown';
  if (key === 'arrowleft') return 'addLinkedNodeLeft';
  if (key === 'arrowright') return 'addLinkedNodeRight';
  if (key === 'a') return 'selectAll';
  if (key === 'y') return 'redo';
  if (key === 'c') return 'copy';
  if (key === 'x') return 'cut';
  if (key === 'v') return 'paste';
  if (key === 'd') return 'duplicate';
  return undefined;
}
