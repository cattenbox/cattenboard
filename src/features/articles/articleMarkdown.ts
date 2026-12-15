import type { JSONContent } from '@tiptap/core';

type Mark = NonNullable<JSONContent['marks']>[number];

function serializeTextNode(node: JSONContent): string {
  const text = node.text ?? '';
  if (!text) return '';

  const marks = node.marks ?? [];
  const has = (type: Mark['type']) => marks.some((mark) => mark.type === type);

  // Code spans ignore every other mark.
  if (has('code')) {
    const fence = text.includes('`') ? '``' : '`';
    const padding = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
    return `${fence}${padding}${text}${padding}${fence}`;
  }

  let out = text;
  if (has('bold')) out = `**${out}**`;
  if (has('italic')) out = `*${out}*`;
  if (has('strike')) out = `~~${out}~~`;
  if (has('highlight')) out = `==${out}==`;
  if (has('underline')) out = `<u>${out}</u>`;

  const link = marks.find((mark) => mark.type === 'link');
  if (link) {
    const href = typeof link.attrs?.href === 'string' ? link.attrs.href : '';
    out = `[${out}](${href})`;
  }

  return out;
}

function serializeInline(nodes: JSONContent[] | undefined): string {
  return (nodes ?? [])
    .map((node) => {
      if (node.type === 'text') return serializeTextNode(node);
      if (node.type === 'hardBreak') return '  \n';
      if (node.type === 'image') {
        const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : '';
        const src = typeof node.attrs?.src === 'string' ? node.attrs.src : '';
        const title = typeof node.attrs?.title === 'string' && node.attrs.title ? ` "${node.attrs.title}"` : '';
        return `![${alt}](${src}${title})`;
      }
      return '';
    })
    .join('');
}

function serializeList(node: JSONContent, ordered: boolean, depth: number): string {
  const start = typeof node.attrs?.start === 'number' ? node.attrs.start : 1;
  const indent = '  '.repeat(depth);

  return (node.content ?? [])
    .map((item, index) => {
      const marker = ordered ? `${start + index}.` : '-';
      const parts = (item.content ?? []).map((child) => {
        const nested = child.type === 'bulletList' || child.type === 'orderedList' || child.type === 'taskList';
        return { text: serializeBlock(child, depth + 1), nested };
      });
      const [first = { text: '', nested: false }, ...rest] = parts;
      const continuation = rest
        .filter((part) => part.text.length > 0)
        .map((part) =>
          part.nested
            ? part.text
            : part.text
                .split('\n')
                .map((line) => `${indent}  ${line}`)
                .join('\n'),
        )
        .join('\n');
      return `${indent}${marker} ${first.text}${continuation ? `\n${continuation}` : ''}`;
    })
    .join('\n');
}

function serializeTaskList(node: JSONContent, depth: number): string {
  const indent = '  '.repeat(depth);
  return (node.content ?? [])
    .map((item) => {
      const checked = Boolean(item.attrs?.checked);
      const marker = checked ? '- [x]' : '- [ ]';
      const parts = (item.content ?? []).map((child) => {
        const nested = child.type === 'bulletList' || child.type === 'orderedList' || child.type === 'taskList';
        return { text: serializeBlock(child, depth + 1), nested };
      });
      const [first = { text: '', nested: false }, ...rest] = parts;
      const continuation = rest
        .filter((part) => part.text.length > 0)
        .map((part) =>
          part.nested
            ? part.text
            : part.text
                .split('\n')
                .map((line) => `${indent}  ${line}`)
                .join('\n'),
        )
        .join('\n');
      return `${indent}${marker} ${first.text}${continuation ? `\n${continuation}` : ''}`;
    })
    .join('\n');
}

function serializeTableCell(cell: JSONContent): string {
  return (cell.content ?? [])
    .map((block) => serializeInline(block.content))
    .join(' ')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim();
}

function serializeTable(node: JSONContent): string {
  const rows = (node.content ?? []).map((row) => (row.content ?? []).map(serializeTableCell));
  const header = rows[0] ?? [];
  if (!header.length) return '';

  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.slice(1).map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}

function serializeBlock(node: JSONContent, listDepth = 0): string {
  switch (node.type) {
    case 'paragraph':
      return serializeInline(node.content);
    case 'heading': {
      const level = typeof node.attrs?.level === 'number' ? Math.min(Math.max(node.attrs.level, 1), 6) : 1;
      return `${'#'.repeat(level)} ${serializeInline(node.content)}`;
    }
    case 'blockquote':
      return (node.content ?? [])
        .map((child) => serializeBlock(child))
        .filter((part) => part.length > 0)
        .join('\n\n')
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    case 'codeBlock': {
      const code = (node.content ?? []).map((child) => child.text ?? '').join('');
      const lang = typeof node.attrs?.language === 'string' && node.attrs.language !== 'plaintext' ? node.attrs.language.trim() : '';
      const fence = code.includes('```') ? '````' : '```';
      return `${fence}${lang}\n${code}${code.endsWith('\n') ? '' : '\n'}${fence}`;
    }
    case 'horizontalRule':
      return '---';
    case 'bulletList':
      return serializeList(node, false, listDepth);
    case 'orderedList':
      return serializeList(node, true, listDepth);
    case 'taskList':
      return serializeTaskList(node, listDepth);
    case 'table':
      return serializeTable(node);
    case 'image':
      return serializeInline([node]);
    case 'callout': {
      const emoji = typeof node.attrs?.emoji === 'string' && node.attrs.emoji && node.attrs.emoji !== 'i' ? `${node.attrs.emoji} ` : '';
      const body = serializeInline(node.content);
      return `${emoji}${body}`
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    }
    case 'toggleBlock': {
      const summary = typeof node.attrs?.summary === 'string' && node.attrs.summary.trim() ? node.attrs.summary.trim() : 'Details';
      const inner = (node.content ?? [])
        .map((child) => serializeBlock(child))
        .filter(Boolean)
        .join('\n\n');
      return `<details>\n<summary>${summary}</summary>\n\n${inner}\n</details>`;
    }
    case 'columns':
      return (node.content ?? [])
        .map((col) =>
          (col.content ?? [])
            .map((child) => serializeBlock(child))
            .filter(Boolean)
            .join('\n\n'),
        )
        .filter(Boolean)
        .join('\n\n');
    case 'resourceEmbed':
      return typeof node.attrs?.title === 'string' ? node.attrs.title : '';
    case 'boardEmbed': {
      const name = typeof node.attrs?.name === 'string' && node.attrs.name ? node.attrs.name : 'Untitled board';
      return `**Board:** ${name}`;
    }
    default:
      return serializeInline(node.content);
  }
}

export function articleJsonToMarkdown(doc: JSONContent): string {
  return (doc.content ?? [])
    .map((node) => serializeBlock(node))
    .filter((block) => block.length > 0)
    .join('\n\n')
    .trim();
}
