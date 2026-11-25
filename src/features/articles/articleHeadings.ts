export type ArticleHeading = { level: 1 | 2 | 3; text: string; index: number };

type JsonNode = { type?: unknown; attrs?: { level?: unknown }; text?: unknown; content?: unknown };

const asNode = (value: unknown): JsonNode | null => (value && typeof value === 'object' ? (value as JsonNode) : null);
const childrenOf = (node: JsonNode): unknown[] => (Array.isArray(node.content) ? node.content : []);

function textOf(node: JsonNode): string {
  if (typeof node.text === 'string') return node.text;
  return childrenOf(node)
    .map((child) => {
      const childNode = asNode(child);
      return childNode ? textOf(childNode) : '';
    })
    .join('');
}

/** Headings (h1-h3) of a TipTap JSON document, in document order. */
export function extractArticleHeadings(content: unknown): ArticleHeading[] {
  const headings: ArticleHeading[] = [];
  let index = 0;

  const visit = (value: unknown) => {
    const node = asNode(value);
    if (!node) return;

    if (node.type === 'heading') {
      const level = node.attrs?.level;
      if (level === 1 || level === 2 || level === 3) {
        const text = textOf(node).trim();
        if (text) headings.push({ level, text, index });
        // Empty headings still render as <hN>, so they keep their DOM slot.
        index += 1;
      }
      return;
    }

    childrenOf(node).forEach(visit);
  };

  visit(content);
  return headings;
}
