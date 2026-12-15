export type SlashCommand =
  | 'ai'
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'toggle'
  | 'columns'
  | 'quote'
  | 'code'
  | 'divider'
  | 'callout'
  | 'image'
  | 'table'
  | 'mindmap'
  | 'slides'
  | 'board';

export type SlashMenuState = {
  open: boolean;
  from: number;
  query: string;
  x: number;
  y: number;
};

export type CalloutTone = 'info' | 'warning' | 'success' | 'danger' | 'purple' | 'neutral';

export const CALLOUT_TONES: Record<
  CalloutTone,
  { label: string; bg: string; border: string; badgeBg: string; swatch: string }
> = {
  info: {
    label: 'Info',
    bg: 'rgba(37, 99, 235, 0.07)',
    border: 'rgba(37, 99, 235, 0.24)',
    badgeBg: '#dbeafe',
    swatch: '#3b82f6',
  },
  warning: {
    label: 'Warning',
    bg: 'rgba(217, 119, 6, 0.09)',
    border: 'rgba(217, 119, 6, 0.28)',
    badgeBg: '#fef3c7',
    swatch: '#f59e0b',
  },
  success: {
    label: 'Success',
    bg: 'rgba(5, 150, 105, 0.08)',
    border: 'rgba(5, 150, 105, 0.26)',
    badgeBg: '#d1fae5',
    swatch: '#10b981',
  },
  danger: {
    label: 'Danger',
    bg: 'rgba(225, 29, 72, 0.08)',
    border: 'rgba(225, 29, 72, 0.26)',
    badgeBg: '#ffe4e6',
    swatch: '#f43f5e',
  },
  purple: {
    label: 'Highlight',
    bg: 'rgba(124, 58, 237, 0.08)',
    border: 'rgba(124, 58, 237, 0.26)',
    badgeBg: '#ede9fe',
    swatch: '#8b5cf6',
  },
  neutral: {
    label: 'Neutral',
    bg: 'rgba(100, 116, 139, 0.08)',
    border: 'rgba(100, 116, 139, 0.24)',
    badgeBg: '#f1f5f9',
    swatch: '#64748b',
  },
};

export const CALLOUT_EMOJIS = ['💡', '📌', '⚠️', '✅', '🔥', '📝', '🚀', '🎯', '💬', '❓'] as const;

export const CODE_BLOCK_LANGUAGES = [
  { value: '', label: 'Plain text' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'python', label: 'Python' },
  { value: 'sql', label: 'SQL' },
  { value: 'go', label: 'Go' },
  { value: 'rust', label: 'Rust' },
  { value: 'java', label: 'Java' },
  { value: 'bash', label: 'Bash / Shell' },
  { value: 'json', label: 'JSON' },
  { value: 'html', label: 'HTML' },
  { value: 'css', label: 'CSS' },
  { value: 'yaml', label: 'YAML' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'mermaid', label: 'Mermaid Diagram' },
  { value: 'cpp', label: 'C / C++' },
] as const;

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
