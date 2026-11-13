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

export type CanvasCommand = 'undo' | 'redo' | 'copy' | 'cut' | 'paste' | 'duplicate';

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;

/** Maps Cmd/Ctrl key combinations to canvas commands. */
export function commandForKey(event: KeyLike): CanvasCommand | undefined {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return undefined;
  const key = event.key.toLowerCase();

  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (event.shiftKey) return undefined;
  if (key === 'y') return 'redo';
  if (key === 'c') return 'copy';
  if (key === 'x') return 'cut';
  if (key === 'v') return 'paste';
  if (key === 'd') return 'duplicate';
  return undefined;
}
