import type { JSONContent } from '@tiptap/core';
import { markLocallyCreatedArticle } from './articleLocalDrafts';

export const emptyContent: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
    },
  ],
};

export function createArticleId() {
  const id =
    'randomUUID' in crypto
      ? crypto.randomUUID()
      : `article-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return markLocallyCreatedArticle(id);
}

export function makeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
}

function applyMark(nodes: JSONContent[], mark: NonNullable<JSONContent['marks']>[number]): JSONContent[] {
  return nodes.map((node) => {
    if (node.type !== 'text') return node;
    const existing = node.marks ?? [];
    // TipTap's `code` mark has `excludes: '_'`, so combining `code` with `bold` / `link`
    // would violate the ProseMirror schema.
    if (existing.some((m) => m.type === 'code' || m.type === mark.type)) return node;
    return {
      ...node,
      marks: [...existing, mark],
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
      { type: 'code', regex: /`([^`\n]+)`/ },
      { type: 'boldItalic', regex: /\*\*\*(?!\s)(.+?)(?<!\s)\*\*\*/ },
      { type: 'bold', regex: /\*\*(?!\s)(.+?)(?<!\s)\*\*/ },
      { type: 'bold', regex: /(?<![A-Za-z0-9_])__(?!\s)(.+?)(?<!\s)__(?![A-Za-z0-9_])/ },
      { type: 'strike', regex: /~~(?!\s)(.+?)(?<!\s)~~/ },
      { type: 'highlight', regex: /==([^=\s](?:[^=]*?[^=\s])?)==/ },
      { type: 'italic', regex: /(?<!\*)\*([^*\s](?:[^*]*?[^*\s])?)\*(?!\*)/ },
      // Intraword underscores (snake_case, URLs with `_`) must never turn into italics.
      { type: 'italic', regex: /(?<![A-Za-z0-9_/:])_([^_\s](?:[^_]*?[^_\s])?)_(?![A-Za-z0-9_/:])/ },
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
    } else if (next.type === 'boldItalic') {
      const inner = applyMark(parseInlineMarkdown(content), { type: 'italic' });
      nodes.push(...applyMark(inner, { type: 'bold' }));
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

type ListKind = 'bulletList' | 'orderedList' | 'taskList';

type ParsedListLine = {
  kind: ListKind;
  indent: number;
  contentIndent: number;
  text: string;
  checked?: boolean;
  orderNumber?: number;
};

function expandLeadingTabs(line: string): string {
  return line.replace(/^\t+/, (tabs) => '  '.repeat(tabs.length));
}

function measureIndent(line: string): number {
  const expanded = expandLeadingTabs(line);
  return expanded.match(/^ */)?.[0].length ?? 0;
}

function stripIndent(line: string, spaces: number): string {
  const expanded = expandLeadingTabs(line);
  let removed = 0;
  while (removed < spaces && expanded[removed] === ' ') {
    removed += 1;
  }
  return expanded.slice(removed);
}

function isHorizontalRuleLine(trimmed: string): boolean {
  return /^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(trimmed);
}

function matchCodeFenceOpen(trimmed: string): { fenceChar: '`' | '~'; fenceLength: number; language: string } | null {
  const match = trimmed.match(/^(`{3,}|~{3,})\s*([^\s`~]*).*$/);
  if (!match) return null;
  const fence = match[1];
  const fenceChar = fence[0] as '`' | '~';
  return {
    fenceChar,
    fenceLength: fence.length,
    language: (match[2] ?? '').trim().toLowerCase(),
  };
}

function isCodeFenceClose(trimmed: string, fenceChar: '`' | '~', minLength: number): boolean {
  const pattern = fenceChar === '`' ? new RegExp(`^\`{${minLength},}\\s*$`) : new RegExp(`^~{${minLength},}\\s*$`);
  return pattern.test(trimmed);
}

function parseListMarker(line: string): ParsedListLine | null {
  const expanded = expandLeadingTabs(line);
  const trimmed = expanded.trim();
  if (!trimmed || isHorizontalRuleLine(trimmed)) return null;

  const taskMatch = expanded.match(/^( *)([-*+])\s+\[([ xX])\]\s+(.*)$/);
  if (taskMatch) {
    return {
      kind: 'taskList',
      indent: taskMatch[1].length,
      contentIndent: Math.max(taskMatch[1].length + 2, taskMatch[0].length - taskMatch[4].length),
      checked: taskMatch[3].toLowerCase() === 'x',
      text: taskMatch[4].trim(),
    };
  }

  const bulletMatch = expanded.match(/^( *)([-*+])\s+(.+)$/);
  if (bulletMatch) {
    return {
      kind: 'bulletList',
      indent: bulletMatch[1].length,
      contentIndent: bulletMatch[1].length + 2,
      text: bulletMatch[3].trim(),
    };
  }

  const orderedMatch = expanded.match(/^( *)(\d+)[.)]\s+(.+)$/);
  if (orderedMatch) {
    return {
      kind: 'orderedList',
      indent: orderedMatch[1].length,
      contentIndent: orderedMatch[1].length + 2,
      orderNumber: Number.parseInt(orderedMatch[2], 10),
      text: orderedMatch[3].trim(),
    };
  }

  return null;
}

function findNextNonEmptyLineIndex(lines: string[], from: number): number {
  for (let i = from; i < lines.length; i += 1) {
    if (lines[i].trim().length > 0) return i;
  }
  return -1;
}

export function textToArticleBlocks(text: string): JSONContent[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: JSONContent[] = [];
  let paragraph: string[] = [];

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

  const readListBlock = (startIndex: number, firstMarker: ParsedListLine): { node: JSONContent; endIndex: number } => {
    const baseIndent = firstMarker.indent;
    const listKind = firstMarker.kind;
    const startOrder = firstMarker.orderNumber ?? 1;
    const items: JSONContent[] = [];
    let index = startIndex;

    while (index < lines.length) {
      const marker = parseListMarker(lines[index]);
      if (!marker || marker.kind !== listKind || Math.abs(marker.indent - baseIndent) > 1) {
        break;
      }

      const itemTextParts: string[] = marker.text ? [marker.text] : [];
      const childBlockLines: string[] = [];
      const childDedupeIndent = Math.max(baseIndent + 2, marker.contentIndent);
      let sawBlankInsideItem = false;
      index += 1;

      while (index < lines.length) {
        const rawLine = lines[index];
        const trimmedLine = rawLine.trim();

        if (!trimmedLine) {
          const nextNonEmpty = findNextNonEmptyLineIndex(lines, index + 1);
          if (nextNonEmpty === -1) {
            index = lines.length;
            break;
          }
          const nextIndent = measureIndent(lines[nextNonEmpty]);
          const nextMarker = parseListMarker(lines[nextNonEmpty]);

          // Indented block after a blank line belongs to the current list item.
          if (nextIndent >= baseIndent + 2) {
            sawBlankInsideItem = true;
            if (childBlockLines.length > 0) childBlockLines.push('');
            index += 1;
            continue;
          }

          // Loose list: blank line followed by another item of the same list kind at baseIndent.
          if (nextMarker && nextMarker.kind === listKind && Math.abs(nextMarker.indent - baseIndent) <= 1) {
            index = nextNonEmpty;
            break;
          }

          // Otherwise the list ends at this blank line.
          index = nextNonEmpty - 1;
          break;
        }

        const lineIndent = measureIndent(rawLine);
        const lineMarker = parseListMarker(rawLine);

        // Sibling or parent list item at <= baseIndent + 1 ends this item.
        if (lineMarker && lineMarker.indent <= baseIndent + 1) {
          break;
        }

        // Unindented top-level structural blocks end the list.
        if (lineIndent <= baseIndent) {
          if (
            matchCodeFenceOpen(trimmedLine) ||
            isHorizontalRuleLine(trimmedLine) ||
            /^(#{1,6})\s+\S/.test(trimmedLine) ||
            /^>\s?/.test(trimmedLine) ||
            (trimmedLine.includes('|') && Boolean(readMarkdownTable(lines, index)))
          ) {
            break;
          }
        }

        // Indented nested list, fenced code block, heading, quote, or paragraph after blank/child blocks
        if (lineIndent >= baseIndent + 2) {
          const isChildStructural =
            Boolean(lineMarker) ||
            Boolean(matchCodeFenceOpen(trimmedLine)) ||
            /^>\s?/.test(trimmedLine) ||
            /^(#{1,6})\s+\S/.test(trimmedLine);

          if (childBlockLines.length > 0 || sawBlankInsideItem || isChildStructural) {
            // If an indented code fence starts inside the list item, consume until its closing fence.
            const fenceOpen = matchCodeFenceOpen(trimmedLine);
            if (fenceOpen) {
              childBlockLines.push(stripIndent(rawLine, Math.min(lineIndent, childDedupeIndent)));
              index += 1;
              while (index < lines.length) {
                const codeRaw = lines[index];
                childBlockLines.push(stripIndent(codeRaw, Math.min(measureIndent(codeRaw), childDedupeIndent)));
                if (isCodeFenceClose(codeRaw.trim(), fenceOpen.fenceChar, fenceOpen.fenceLength)) {
                  index += 1;
                  break;
                }
                index += 1;
              }
              continue;
            }

            childBlockLines.push(stripIndent(rawLine, Math.min(lineIndent, childDedupeIndent)));
            index += 1;
            continue;
          }
        }

        // Tight continuation line of the item's opening paragraph.
        if (!sawBlankInsideItem && childBlockLines.length === 0) {
          itemTextParts.push(trimmedLine);
          index += 1;
          continue;
        }

        break;
      }

      const firstParaText = itemTextParts.join(' ').trim();
      const firstParaContent = textNode(firstParaText);
      const firstParagraph: JSONContent = firstParaContent.length
        ? { type: 'paragraph', content: firstParaContent }
        : { type: 'paragraph' };

      const nestedBlocks = childBlockLines.length > 0 ? textToArticleBlocks(childBlockLines.join('\n')) : [];
      const itemContent = [firstParagraph, ...nestedBlocks];

      if (listKind === 'taskList') {
        items.push({
          type: 'taskItem',
          attrs: { checked: Boolean(marker.checked) },
          content: itemContent,
        });
      } else {
        items.push({
          type: 'listItem',
          content: itemContent,
        });
      }
    }

    const listNode: JSONContent = {
      type: listKind,
      ...(listKind === 'orderedList' && startOrder !== 1 ? { attrs: { start: startOrder } } : {}),
      content: items,
    };

    return { node: listNode, endIndex: index - 1 };
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const trimmed = line.trim();

    const fenceOpen = matchCodeFenceOpen(trimmed);
    if (fenceOpen) {
      flushParagraph();
      const codeLines: string[] = [];
      const fenceIndent = measureIndent(line);
      lineIndex += 1;
      while (lineIndex < lines.length) {
        const current = lines[lineIndex];
        if (isCodeFenceClose(current.trim(), fenceOpen.fenceChar, fenceOpen.fenceLength)) {
          break;
        }
        codeLines.push(fenceIndent > 0 ? stripIndent(current, fenceIndent) : current);
        lineIndex += 1;
      }
      blocks.push({
        type: 'codeBlock',
        ...(fenceOpen.language ? { attrs: { language: fenceOpen.language } } : {}),
        content: rawTextNode(codeLines.join('\n')),
      });
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    const markdownTable = readMarkdownTable(lines, lineIndex);
    if (markdownTable) {
      flushParagraph();
      blocks.push(tableNode(markdownTable.table));
      lineIndex = markdownTable.endIndex;
      continue;
    }

    if (isHorizontalRuleLine(trimmed)) {
      flushParagraph();
      blocks.push({ type: 'horizontalRule' });
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        content: textNode(heading[2].trim()),
      });
      continue;
    }

    const standaloneImage = trimmed.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+|\/[^)\s]+)(?:\s+"([^"]*)")?\)$/);
    if (standaloneImage) {
      flushParagraph();
      blocks.push({
        type: 'image',
        attrs: {
          alt: standaloneImage[1],
          src: standaloneImage[2],
          ...(standaloneImage[3] ? { title: standaloneImage[3] } : {}),
        },
      });
      continue;
    }

    if (/^>(?:\s+.*|\s*)$/.test(trimmed)) {
      flushParagraph();
      const quoteLines: string[] = [];
      while (lineIndex < lines.length) {
        const currentTrimmed = lines[lineIndex].trim();
        const quoteMatch = currentTrimmed.match(/^>\s?(.*)$/);
        if (!quoteMatch) break;
        quoteLines.push(quoteMatch[1]);
        lineIndex += 1;
      }
      lineIndex -= 1;
      blocks.push({
        type: 'blockquote',
        content: textToArticleBlocks(quoteLines.join('\n')),
      });
      continue;
    }

    const listMarker = parseListMarker(line);
    if (listMarker) {
      flushParagraph();
      const parsedList = readListBlock(lineIndex, listMarker);
      blocks.push(parsedList.node);
      lineIndex = parsedList.endIndex;
      continue;
    }

    paragraph.push(trimmed);
  }

  flushParagraph();

  return blocks.length ? blocks : [{ type: 'paragraph' }];
}

// Inline patterns that are strong enough signals to treat a plain-text paste
// as markdown. Bare *italic*/_italic_ is intentionally excluded: too many
// false positives (snake_case, math). Block markers below cover those cases.
const inlineMarkdownPatterns = [
  /\[[^\]]+\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+|#[^)\s]+|\/[^)\s]+)\)/,
  /`[^`\n]+`/,
  /(^|[^\w*])\*\*(?!\s)[^*\n]*?\S\*\*(?!\*)/,
  /(^|[^\w_])__(?!\s)[^_\n]*?\S__(?!_)/,
  /~~(?!\s)[^~\n]*?\S~~/,
];

export function looksLikeMarkdown(text: string): boolean {
  const source = text.replace(/\r\n/g, '\n');
  if (!source.trim()) return false;

  const lines = source.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (!trimmed) continue;
    if (matchCodeFenceOpen(trimmed)) return true;
    if (/^#{1,6}\s+\S/.test(trimmed)) return true;
    if (/^>\s+\S/.test(trimmed)) return true;
    if (/^[-*+]\s+\[[ xX]\]\s+\S/.test(trimmed)) return true;
    if (/^[-*+]\s+\S/.test(trimmed)) return true;
    if (/^\d+[.)]\s+\S/.test(trimmed)) return true;
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
    if (/^!\[[^\]]*\]\((https?:\/\/[^)\s]+|\/[^)\s]+)(?:\s+"[^"]*")?\)$/.test(trimmed)) return true;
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
