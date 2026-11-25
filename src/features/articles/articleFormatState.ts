export type ArticleBlockType = 'paragraph' | 'h1' | 'h2' | 'h3';

export type ArticleFormatState = {
  block: ArticleBlockType;
  bold: boolean;
  italic: boolean;
  bulletList: boolean;
  orderedList: boolean;
  blockquote: boolean;
  link: boolean;
};

export type FormatStateSource = { isActive: (name: string, attributes?: Record<string, unknown>) => boolean };

function readBlockType(editor: FormatStateSource): ArticleBlockType {
  if (editor.isActive('heading', { level: 1 })) return 'h1';
  if (editor.isActive('heading', { level: 2 })) return 'h2';
  if (editor.isActive('heading', { level: 3 })) return 'h3';
  return 'paragraph';
}

export function readFormatState(editor: FormatStateSource): ArticleFormatState {
  return {
    block: readBlockType(editor),
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    blockquote: editor.isActive('blockquote'),
    link: editor.isActive('link'),
  };
}

export function toggleButtonState(active: boolean): { className: string; 'aria-pressed': boolean } {
  return { className: active ? 'active' : '', 'aria-pressed': active };
}
