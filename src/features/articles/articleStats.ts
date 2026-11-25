/** The AI result may only replace the range if it still holds the text that was sent. */
export function canApplyRewrite(currentText: string, originalText: string): boolean {
  const original = originalText.trim();
  return original.length > 0 && currentText.trim() === original;
}
