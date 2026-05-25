export type SlashCommand = 'ai' | 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'bullet' | 'ordered' | 'quote' | 'code' | 'divider' | 'callout' | 'image' | 'table' | 'board';

export type SlashMenuState = {
  open: boolean;
  from: number;
  query: string;
  x: number;
  y: number;
};

export const AUTOSAVE_DELAY_MS = 1400;
export const slashMenuWidth = 280;
export const slashMenuMaxHeight = 360;

export const textColors = [
  '#0f172a', '#334155', '#64748b', '#94a3b8',
  '#991b1b', '#dc2626', '#f97316', '#d97706',
  '#a16207', '#65a30d', '#16a34a', '#059669',
  '#0891b2', '#0284c7', '#2563eb', '#4f46e5',
  '#7c3aed', '#9333ea', '#c026d3', '#db2777',
  '#111827', '#ffffff', '#f8fafc', '#e2e8f0',
];
export const highlightColors = [
  '#fef3c7', '#fde68a', '#fed7aa', '#fecaca',
  '#fbcfe8', '#e9d5ff', '#ddd6fe', '#dbeafe',
  '#bfdbfe', '#cffafe', '#ccfbf1', '#bbf7d0',
  '#dcfce7', '#ecfccb', '#fef9c3', '#f1f5f9',
  '#e2e8f0', '#cbd5e1', '#fee2e2', '#ffedd5',
  '#fefce8', '#dcfce7', '#e0f2fe', '#ede9fe',
];
export const fontFamilies = [
  { label: 'Sans', value: 'Inter, ui-sans-serif, system-ui' },
  { label: 'Serif', value: 'Georgia, ui-serif, serif' },
  { label: 'Mono', value: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
];

export const closedSlashMenu: SlashMenuState = {
  open: false,
  from: 0,
  query: '',
  x: 0,
  y: 0,
};
