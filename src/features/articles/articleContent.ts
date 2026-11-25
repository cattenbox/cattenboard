import type { JSONContent } from '@tiptap/core';

export const emptyContent: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
    },
  ],
};
export function createArticleId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `article-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function makeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
}

function applyMark(nodes: JSONContent[], mark: NonNullable<JSONContent['marks']>[number]): JSONContent[] {
  return nodes.map((node) => {
    if (node.type !== 'text') return node;
    return {
      ...node,
      marks: [...(node.marks ?? []), mark],
    };
  });
}

function parseInlineMarkdown(value: string): JSONContent[] {
  const nodes: JSONContent[] = [];
  let index = 0;

  const pushText = (text: string, marks?: JSONContent['marks']) => {
    if (!text) return;
    nodes.push(marks?.length ? { type: 'text', text, marks } : { type: 'text', text });
  };

  const findNext = (source: string) => {
    const patterns = [
      { type: 'link', regex: /\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+|#[^)\s]+|\/[^)\s]+)\)/ },
      { type: 'code', regex: /`([^`]+)`/ },
      { type: 'bold', regex: /\*\*([^*]+)\*\*/ },
      { type: 'bold', regex: /__([^_]+)__/ },
      { type: 'strike', regex: /~~([^~]+)~~/ },
      { type: 'highlight', regex: /==([^=\s][^=]*?)==/ },
      { type: 'italic', regex: /(?<!\*)\*([^*\s][^*]*?)\*(?!\*)/ },
      { type: 'italic', regex: /(?<!_)_([^_\s][^_]*?)_(?!_)/ },
    ] as const;

    return patterns
      .map((pattern) => {
        const match = pattern.regex.exec(source);
        return match ? { ...pattern, match, at: match.index } : null;
      })
      .filter((match): match is NonNullable<typeof match> => Boolean(match))
      .sort((a, b) => a.at - b.at || b.match[0].length - a.match[0].length)[0];
  };

  while (index < value.length) {
    const next = findNext(value.slice(index));
    if (!next) {
      pushText(value.slice(index));
      break;
    }

    pushText(value.slice(index, index + next.at));
    const content = next.match[1];

    if (next.type === 'link') {
      nodes.push(
        ...applyMark(parseInlineMarkdown(content), {
          type: 'link',
          attrs: { href: next.match[2] },
        }),
      );
    } else if (next.type === 'code') {
      pushText(content, [{ type: 'code' }]);
    } else {
      nodes.push(
        ...applyMark(parseInlineMarkdown(content), {
          type: next.type,
        }),
      );
    }

    index += next.at + next.match[0].length;
  }

  return nodes;
}

type MarkdownTable = {
  headers: string[];
  rows: string[][];
};

function splitMarkdownTableRow(line: string) {
  const trimmed = line.trim();
  const source = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed;
  const row = source.endsWith('|') ? source.slice(0, -1) : source;
  const cells: string[] = [];
  let cell = '';
  let escaped = false;

  for (const char of row) {
    if (escaped) {
      cell += char;
      escaped = false;
      continue;
    }

    if (char === '\\') {
      escaped = true;
      continue;
    }

    if (char === '|') {
      cells.push(cell.trim());
      cell = '';
      continue;
    }

    cell += char;
  }

  if (escaped) cell += '\\';
  cells.push(cell.trim());
  return cells;
}

function isMarkdownTableSeparator(line: string) {
  const cells = splitMarkdownTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function normalizeMarkdownTableRow(cells: string[], width: number) {
  return Array.from({ length: width }, (_, index) => cells[index] ?? '');
}

function readMarkdownTable(lines: string[], start: number): { table: MarkdownTable; endIndex: number } | undefined {
  const headerCells = splitMarkdownTableRow(lines[start] ?? '');
  const separator = lines[start + 1] ?? '';

  if (headerCells.length < 2 || !isMarkdownTableSeparator(separator)) return undefined;

  const separatorCells = splitMarkdownTableRow(separator);
  const width = Math.max(headerCells.length, separatorCells.length);
  const rows: string[][] = [];
  let index = start + 2;

  while (index < lines.length) {
    const trimmed = lines[index].trim();
    if (!trimmed || !trimmed.includes('|') || isMarkdownTableSeparator(trimmed)) break;

    const cells = splitMarkdownTableRow(trimmed);
    if (cells.length < 2) break;

    rows.push(normalizeMarkdownTableRow(cells, width));
    index += 1;
  }

  return {
    table: {
      headers: normalizeMarkdownTableRow(headerCells, width),
      rows,
    },
    endIndex: index - 1,
  };
}

export function textToArticleBlocks(text: string): JSONContent[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: JSONContent[] = [];
  let paragraph: string[] = [];
  let bulletItems: string[] = [];
  let orderedItems: string[] = [];
  let taskItems: Array<{ checked: boolean; text: string }> = [];
  let codeLines: string[] = [];
  let codeLanguage = '';
  let inCode = false;

  const textNode = (value: string): JSONContent[] => (value ? parseInlineMarkdown(value) : []);
  const rawTextNode = (value: string): JSONContent[] => (value ? [{ type: 'text', text: value }] : []);
  const tableCellNode = (type: 'tableCell' | 'tableHeader', value: string): JSONContent => {
    const content = textNode(value);
    return {
      type,
      content: [
        content.length
          ? {
              type: 'paragraph',
              content,
            }
          : {
              type: 'paragraph',
            },
      ],
    };
  };
  const tableNode = (table: MarkdownTable): JSONContent => ({
    type: 'table',
    content: [
      {
        type: 'tableRow',
        content: table.headers.map((cell) => tableCellNode('tableHeader', cell)),
      },
      ...table.rows.map((row) => ({
        type: 'tableRow',
        content: row.map((cell) => tableCellNode('tableCell', cell)),
      })),
    ],
  });
  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push({
      type: 'paragraph',
      content: textNode(paragraph.join(' ').trim()),
    });
    paragraph = [];
  };
  const flushBulletList = () => {
    if (!bulletItems.length) return;
    blocks.push({
      type: 'bulletList',
      content: bulletItems.map((item) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: textNode(item) }],
      })),
    });
    bulletItems = [];
  };
  const flushOrderedList = () => {
    if (!orderedItems.length) return;
    blocks.push({
      type: 'orderedList',
      content: orderedItems.map((item) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: textNode(item) }],
      })),
    });
    orderedItems = [];
  };
  const flushTaskList = () => {
    if (!taskItems.length) return;
    blocks.push({
      type: 'taskList',
      content: taskItems.map((item) => ({
        type: 'taskItem',
        attrs: { checked: item.checked },
        content: [{ type: 'paragraph', content: textNode(item.text) }],
      })),
    });
    taskItems = [];
  };
  const flushLooseBlocks = () => {
    flushParagraph();
    flushBulletList();
    flushOrderedList();
    flushTaskList();
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      if (inCode) {
        blocks.push({
          type: 'codeBlock',
          ...(codeLanguage ? { attrs: { language: codeLanguage } } : {}),
          content: rawTextNode(codeLines.join('\n')),
        });
        codeLines = [];
        codeLanguage = '';
        inCode = false;
      } else {
        flushLooseBlocks();
        codeLanguage = trimmed.slice(3).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (!trimmed) {
      flushLooseBlocks();
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      flushLooseBlocks();
      blocks.push({ type: 'horizontalRule' });
      continue;
    }

    const markdownTable = readMarkdownTable(lines, lineIndex);
    if (markdownTable) {
      flushLooseBlocks();
      blocks.push(tableNode(markdownTable.table));
      lineIndex = markdownTable.endIndex;
      continue;
    }

    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushLooseBlocks();
      blocks.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        content: textNode(heading[2].trim()),
      });
      continue;
    }

    const quote = trimmed.match(/^>\s+(.+)$/);
    if (quote) {
      flushLooseBlocks();
      blocks.push({
        type: 'blockquote',
        content: [{ type: 'paragraph', content: textNode(quote[1].trim()) }],
      });
      continue;
    }

    const taskMatch = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (taskMatch) {
      flushParagraph();
      flushBulletList();
      flushOrderedList();
      taskItems.push({
        checked: taskMatch[1].toLowerCase() === 'x',
        text: taskMatch[2].trim(),
      });
      continue;
    }

    const unordered = trimmed.match(/^[-*+]\s+(.+)$/);
    if (unordered) {
      flushParagraph();
      flushOrderedList();
      flushTaskList();
      bulletItems.push(unordered[1].trim());
      continue;
    }

    const ordered = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (ordered) {
      flushParagraph();
      flushBulletList();
      flushTaskList();
      orderedItems.push(ordered[1].trim());
      continue;
    }

    flushBulletList();
    flushOrderedList();
    flushTaskList();
    paragraph.push(trimmed);
  }

  if (inCode) {
    blocks.push({
      type: 'codeBlock',
      ...(codeLanguage ? { attrs: { language: codeLanguage } } : {}),
      content: rawTextNode(codeLines.join('\n')),
    });
  }
  flushLooseBlocks();

  return blocks.length ? blocks : [{ type: 'paragraph' }];
}

// Inline patterns that are strong enough signals to treat a plain-text paste
// as markdown. Bare *italic*/_italic_ is intentionally excluded: too many
// false positives (snake_case, math). Block markers below cover those cases.
const inlineMarkdownPatterns = [
  /\[[^\]]+\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+|#[^)\s]+|\/[^)\s]+)\)/,
  /`[^`\n]+`/,
  /(^|[^\w*])\*\*[^*\n]+\*\*(?!\*)/,
  /(^|[^\w_])__[^_\n]+__(?!_)/,
  /~~[^~\n]+~~/,
];

export function looksLikeMarkdown(text: string): boolean {
  const source = text.replace(/\r\n/g, '\n');
  if (!source.trim()) return false;

  const lines = source.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('```')) return true;
    if (/^#{1,6}\s+\S/.test(trimmed)) return true;
    if (/^>\s+\S/.test(trimmed)) return true;
    if (/^[-*+]\s+\[[ xX]\]\s+\S/.test(trimmed)) return true;
    if (/^[-*+]\s+\S/.test(trimmed)) return true;
    if (/^\d+[.)]\s+\S/.test(trimmed)) return true;
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
    if (trimmed.includes('|') && readMarkdownTable(lines, index)) return true;
  }

  return inlineMarkdownPatterns.some((pattern) => pattern.test(source));
}
export function extractEmbeddedBoardIds(content: JSONContent) {
  const boardIds = new Set<string>();

  const visit = (node: JSONContent) => {
    if (node.type === 'boardEmbed' && typeof node.attrs?.boardId === 'string') {
      boardIds.add(node.attrs.boardId);
    }

    node.content?.forEach(visit);
  };

  visit(content);
  return Array.from(boardIds);
}
