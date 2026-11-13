

export type ArticleContentNode = {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: ArticleContentNode[];
};

export function applyInlineMark(nodes: ArticleContentNode[], mark: NonNullable<ArticleContentNode['marks']>[number]) {
  return nodes.map((node) => {
    if (node.type !== 'text') return node;
    return {
      ...node,
      marks: [...(node.marks ?? []), mark],
    };
  });
}

export function parseInlineMarkdown(value: string): ArticleContentNode[] {
  const nodes: ArticleContentNode[] = [];
  let index = 0;

  const pushText = (text: string, marks?: ArticleContentNode['marks']) => {
    if (!text) return;
    nodes.push(marks?.length ? { type: 'text', text, marks } : { type: 'text', text });
  };

  const findNext = (source: string) => {
    const patterns = [
      { type: 'link', regex: /\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+|#[^)\s]+|\/[^)\s]+)\)/ },
      { type: 'code', regex: /`([^`]+)`/ },
      { type: 'bold', regex: /\*\*([^*]+)\*\*/ },
      { type: 'bold', regex: /__([^_]+)__/ },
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
        ...applyInlineMark(parseInlineMarkdown(content), {
          type: 'link',
          attrs: { href: next.match[2] },
        }),
      );
    } else if (next.type === 'code') {
      pushText(content, [{ type: 'code' }]);
    } else {
      nodes.push(...applyInlineMark(parseInlineMarkdown(content), { type: next.type }));
    }

    index += next.at + next.match[0].length;
  }

  return nodes;
}

export type MarkdownTable = {
  headers: string[];
  rows: string[][];
};

export function splitMarkdownTableRow(line: string) {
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

export function isMarkdownTableSeparator(line: string) {
  const cells = splitMarkdownTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

export function normalizeMarkdownTableRow(cells: string[], width: number) {
  return Array.from({ length: width }, (_, index) => cells[index] ?? '');
}

export function readMarkdownTable(lines: string[], start: number): { table: MarkdownTable; endIndex: number } | undefined {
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

export function articleTableNode(table: MarkdownTable): ArticleContentNode {
  const tableCellNode = (type: 'tableCell' | 'tableHeader', value: string): ArticleContentNode => {
    const content = parseInlineMarkdown(value);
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

  return {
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
  };
}

export function textToArticleContent(text: string) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const content: ArticleContentNode[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;

    const table = readMarkdownTable(lines, index);
    if (table) {
      content.push(articleTableNode(table.table));
      index = table.endIndex;
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      content.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        content: parseInlineMarkdown(heading[2]),
      });
      continue;
    }

    const bullet = line.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      content.push({
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: parseInlineMarkdown(bullet[1]) }],
          },
        ],
      });
      continue;
    }

    content.push({
      type: 'paragraph',
      content: parseInlineMarkdown(line.replace(/^>\s*/, '')),
    });
  }

  return {
    type: 'doc',
    content: content.length ? content : [{ type: 'paragraph' }],
  };
}

export function articleContentToHtml(text: string) {
  const escapeHtml = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');

  const renderInline = (value: string) =>
    parseInlineMarkdown(value)
      .map((node) => {
        let html = escapeHtml(node.text ?? '');
        for (const mark of node.marks ?? []) {
          if (mark.type === 'bold') html = `<strong>${html}</strong>`;
          if (mark.type === 'italic') html = `<em>${html}</em>`;
          if (mark.type === 'code') html = `<code>${html}</code>`;
          if (mark.type === 'link' && typeof mark.attrs?.href === 'string') {
            html = `<a href="${escapeHtml(mark.attrs.href)}">${html}</a>`;
          }
        }
        return html;
      })
      .join('');

  const renderTable = (table: MarkdownTable) => {
    const header = `<tr>${table.headers.map((cell) => `<th>${renderInline(cell)}</th>`).join('')}</tr>`;
    const body = table.rows.map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`).join('');
    return `<table><thead>${header}</thead><tbody>${body}</tbody></table>`;
  };

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;

    const table = readMarkdownTable(lines, index);
    if (table) {
      html.push(renderTable(table.table));
      index = table.endIndex;
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      html.push(`<h${heading[1].length}>${renderInline(heading[2])}</h${heading[1].length}>`);
      continue;
    }

    html.push(`<p>${renderInline(line.replace(/^[-*]\s+/, '').replace(/^>\s*/, ''))}</p>`);
  }

  return html.join('');
}
