/** The AI result may only replace the range if it still holds the text that was sent. */
export function canApplyRewrite(currentText: string, originalText: string): boolean {
  const original = originalText.trim();
  return original.length > 0 && currentText.trim() === original;
}

export type RewriteRange = { from: number; to: number };

/** Keeps a pending rewrite range attached to its text across edits; null once the text is gone. */
export function mapRewriteRange(range: RewriteRange, map: (pos: number, assoc: -1 | 1) => number): RewriteRange | null {
  const from = map(range.from, 1);
  const to = map(range.to, -1);
  return to > from ? { from, to } : null;
}

// Hiragana/Katakana, CJK ideographs and Hangul have no spaces between words.
const cjkCharacterPattern = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/g;
const wordPattern = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

export function countArticleWords(text: string): number {
  const cjkCount = text.match(cjkCharacterPattern)?.length ?? 0;
  const wordCount = text.replace(cjkCharacterPattern, ' ').match(wordPattern)?.length ?? 0;
  return cjkCount + wordCount;
}

export function estimateReadingMinutes(wordCount: number): number {
  if (wordCount <= 0) return 1;
  return Math.max(1, Math.ceil(wordCount / 260));
}
