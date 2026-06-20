export function siteUrl(): string {
  const raw =
    process.env.PUBLIC_SITE_URL ||
    process.env.OPENROUTER_SITE_URL ||
    'http://localhost:5173';
  return raw.replace(/\/+$/, '');
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function renderPublicArticleHtml(
  baseHtml: string,
  article: { title: string; excerpt: string; publicShareId: string },
): string {
  const ogTags = `
    <meta property="og:title" content="${escapeHtml(article.title)}" />
    <meta property="og:description" content="${escapeHtml(article.excerpt)}" />
    <meta property="og:type" content="article" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${escapeHtml(article.title)}" />
    <meta name="twitter:description" content="${escapeHtml(article.excerpt)}" />
  `;
  return baseHtml.replace('</head>', `${ogTags}</head>`);
}
