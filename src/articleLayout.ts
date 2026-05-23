export const ARTICLE_REFERENCE_WIDTH = 282;
export const ARTICLE_REFERENCE_MIN_HEIGHT = 150;
export const ARTICLE_REFERENCE_PADDING = 14;
export const ARTICLE_REFERENCE_ICON_SIZE = 34;
export const ARTICLE_REFERENCE_TITLE_X = 58;
export const ARTICLE_REFERENCE_TITLE_FONT_SIZE = 16;
export const ARTICLE_REFERENCE_TITLE_LINE_HEIGHT = 1.15;
export const ARTICLE_REFERENCE_TITLE_GAP = 6;
export const ARTICLE_REFERENCE_EXCERPT_FONT_SIZE = 12;
export const ARTICLE_REFERENCE_EXCERPT_LINE_HEIGHT = 1.18;
export const ARTICLE_REFERENCE_FOOTER_OFFSET = 26;
export const ARTICLE_REFERENCE_RIGHT_PADDING = 18;

export function estimateArticleTitleLines(text: string, width: number, fontSize = ARTICLE_REFERENCE_TITLE_FONT_SIZE) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return 1;

  const weightedLength = Array.from(normalized).reduce((sum, char) => {
    if (/\s/.test(char)) return sum + 0.35;
    if (/[\u2E80-\u9FFF\uF900-\uFAFF]/.test(char)) return sum + 1;
    if (/[A-Z0-9]/.test(char)) return sum + 0.66;
    return sum + 0.56;
  }, 0);

  return Math.max(1, Math.ceil((weightedLength * fontSize) / Math.max(1, width)));
}

export function getArticleReferenceLayout({
  title,
  width = ARTICLE_REFERENCE_WIDTH,
  height = ARTICLE_REFERENCE_MIN_HEIGHT,
}: {
  title: string;
  width?: number;
  height?: number;
}) {
  const articleWidth = Math.max(120, Math.abs(width));
  const contentWidth = Math.max(56, articleWidth - ARTICLE_REFERENCE_TITLE_X - ARTICLE_REFERENCE_RIGHT_PADDING);
  const titleLines = estimateArticleTitleLines(title, contentWidth, ARTICLE_REFERENCE_TITLE_FONT_SIZE);
  const titleHeight = Math.ceil(titleLines * ARTICLE_REFERENCE_TITLE_FONT_SIZE * ARTICLE_REFERENCE_TITLE_LINE_HEIGHT);
  const excerptY = ARTICLE_REFERENCE_PADDING + titleHeight + ARTICLE_REFERENCE_TITLE_GAP;
  const minExcerptHeight = Math.ceil(ARTICLE_REFERENCE_EXCERPT_FONT_SIZE * ARTICLE_REFERENCE_EXCERPT_LINE_HEIGHT * 2);
  const requiredHeight = Math.ceil(excerptY + minExcerptHeight + 8 + ARTICLE_REFERENCE_FOOTER_OFFSET);
  const articleHeight = Math.max(ARTICLE_REFERENCE_MIN_HEIGHT, Math.abs(height), requiredHeight);
  const footerY = Math.max(excerptY + minExcerptHeight + 8, articleHeight - ARTICLE_REFERENCE_FOOTER_OFFSET);

  return {
    width: articleWidth,
    height: articleHeight,
    contentWidth,
    titleHeight,
    excerptY,
    footerY,
    excerptHeight: Math.max(0, footerY - excerptY - 8),
  };
}
