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

export function textToArticleBlocks(text: string): JSONContent[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: JSONContent[] = [];
  let paragraph: string[] = [];
  let bulletItems: string[] = [];
  let orderedItems: string[] = [];
  let codeLines: string[] = [];
  let inCode = false;

  const textNode = (value: string): JSONContent[] => (value ? parseInlineMarkdown(value) : []);
  const rawTextNode = (value: string): JSONContent[] => (value ? [{ type: 'text', text: value }] : []);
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
  const flushLooseBlocks = () => {
    flushParagraph();
    flushBulletList();
    flushOrderedList();
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      if (inCode) {
        blocks.push({
          type: 'codeBlock',
          content: rawTextNode(codeLines.join('\n')),
        });
        codeLines = [];
        inCode = false;
      } else {
        flushLooseBlocks();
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

    const unordered = trimmed.match(/^[-*+]\s+(.+)$/);
    if (unordered) {
      flushParagraph();
      flushOrderedList();
      bulletItems.push(unordered[1].trim());
      continue;
    }

    const ordered = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (ordered) {
      flushParagraph();
      flushBulletList();
      orderedItems.push(ordered[1].trim());
      continue;
    }

    flushBulletList();
    flushOrderedList();
    paragraph.push(trimmed);
  }

  if (inCode) {
    blocks.push({
      type: 'codeBlock',
      content: rawTextNode(codeLines.join('\n')),
    });
  }
  flushLooseBlocks();

  return blocks.length ? blocks : [{ type: 'paragraph' }];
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
