import type { SlashCommand } from './articleEditorConfig';

// English shorthands so `/h1`, `/list`, `/table`, `/todo`, `/columns` work in every UI language.
export const slashCommandKeywords: Record<SlashCommand, readonly string[]> = {
  ai: ['ai', 'write', 'generate'],
  paragraph: ['p', 'paragraph', 'text'],
  heading1: ['h1', 'heading1', 'title'],
  heading2: ['h2', 'heading2', 'subtitle'],
  heading3: ['h3', 'heading3'],
  bullet: ['ul', 'bullet', 'list', 'unordered'],
  ordered: ['ol', 'ordered', 'numbered', 'list'],
  task: ['todo', 'task', 'check', 'checkbox'],
  toggle: ['toggle', 'details', 'fold', 'faq'],
  columns: ['columns', 'column', 'col', 'grid2', 'split'],
  quote: ['quote', 'blockquote'],
  code: ['code', 'codeblock', 'pre'],
  divider: ['hr', 'divider', 'line', 'separator'],
  callout: ['callout', 'note', 'tip', 'highlight'],
  image: ['img', 'image', 'picture', 'photo'],
  table: ['table', 'grid'],
  mindmap: ['map', 'mind', 'mindmap'],
  slides: ['slide', 'deck', 'ppt'],
  board: ['board', 'canvas', 'whiteboard', 'embed'],
};

export type SlashCommandOption = { id: SlashCommand; label: string; description: string };

export function filterSlashCommands<T extends SlashCommandOption>(commands: readonly T[], query: string): T[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...commands];

  return commands.filter(
    (command) =>
      command.id.toLowerCase().startsWith(normalized) ||
      command.label.toLowerCase().includes(normalized) ||
      command.description.toLowerCase().includes(normalized) ||
      slashCommandKeywords[command.id].some((keyword) => keyword.startsWith(normalized)),
  );
}

export function nextSlashIndex(current: number, delta: 1 | -1, total: number): number {
  if (total <= 0) return 0;
  return (((current + delta) % total) + total) % total;
}

export type SlashKeyEvent = { key: string; isComposing?: boolean; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean };

export function slashMenuKeyAction(event: SlashKeyEvent): 'next' | 'prev' | 'run' | null {
  if (event.isComposing) return null;
  if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.key === 'ArrowDown') return 'next';
  if (event.key === 'ArrowUp') return 'prev';
  if (event.key === 'Enter') return 'run';
  return null;
}
