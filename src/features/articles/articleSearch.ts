import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';

export type ArticleTextMatch = {
  from: number;
  to: number;
};

/**
 * Finds non-overlapping text matches across every textblock in a ProseMirror document,
 * returning exact `{ from, to }` document positions.
 */
export function findTextMatchesInDoc(
  doc: ProseMirrorNode,
  query: string,
  caseSensitive = false,
): ArticleTextMatch[] {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: ArticleTextMatch[] = [];

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;

    let blockText = '';
    const offsetMap: number[] = [];

    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i += 1) {
          offsetMap.push(pos + 1 + offset + i);
        }
        blockText += child.text;
      } else {
        // Inline leaf node (e.g. hardBreak / inline image) acts as boundary so matches don't cross it.
        offsetMap.push(-1);
        blockText += '\ufffc';
      }
    });

    const haystack = caseSensitive ? blockText : blockText.toLowerCase();
    let searchFrom = 0;

    while (searchFrom <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, searchFrom);
      if (idx === -1) break;

      let crossesNonText = false;
      for (let k = 0; k < needle.length; k += 1) {
        if (offsetMap[idx + k] === -1) {
          crossesNonText = true;
          break;
        }
      }

      if (!crossesNonText) {
        const from = offsetMap[idx];
        const to = offsetMap[idx + needle.length - 1] + 1;
        matches.push({ from, to });
      }
      searchFrom = idx + Math.max(1, needle.length);
    }

    return false;
  });

  return matches;
}

/**
 * Applies replacement across all matches in reverse document order so earlier offsets
 * remain valid in a single undoable transaction.
 */
export function replaceMatchesInTransaction(
  tr: Transaction,
  matches: readonly ArticleTextMatch[],
  replacement: string,
): Transaction {
  const ordered = [...matches].sort((a, b) => b.from - a.from);
  for (const match of ordered) {
    tr.insertText(replacement, match.from, match.to);
  }
  return tr;
}
