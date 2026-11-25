export function renderPublicArticleHtml(
  baseHtml: string,
  article: { title: string; excerpt: string; publicShareId: string },
): string {
  const safeTitle = escapeHtml(article.title || 'Untitled article');
  const safeExcerpt = escapeHtml(article.excerpt || '');
  const ogTags = `
    <meta property="og:title" content="${safeTitle}" />
    <meta property="og:description" content="${safeExcerpt}" />
    <meta property="og:type" content="article" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${safeTitle}" />
    <meta name="twitter:description" content="${safeExcerpt}" />
  `;
  return injectTitleAndMeta(baseHtml, `${safeTitle} — Cattenbox`, ogTags);
}

export function renderPublicBoardHtml(
  baseHtml: string,
  board: { name: string; publicShareId: string },
): string {
  const safeTitle = escapeHtml(board.name || 'Shared Whiteboard');
  const ogTags = `
    <meta property="og:title" content="${safeTitle}" />
    <meta property="og:type" content="website" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${safeTitle}" />
  `;
  return injectTitleAndMeta(baseHtml, `${safeTitle} — Cattenbox`, ogTags);
}

function injectTitleAndMeta(baseHtml: string, pageTitle: string, ogTags: string): string {
  const withTitle = baseHtml.replace(/<title>[^<]*<\/title>/i, `<title>${pageTitle}</title>`);
  return withTitle.replace('</head>', `${ogTags}</head>`);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
