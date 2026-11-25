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
