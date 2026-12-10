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

export type SeoMeta = {
  title: string;
  description: string;
  canonical: string;
  ogType?: string;
  ogImage?: string;
};

export function injectMeta(html: string, meta: SeoMeta): string {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const canonical = escapeHtml(meta.canonical);
  const ogType = escapeHtml(meta.ogType ?? 'website');
  const image = meta.ogImage ? escapeHtml(meta.ogImage) : '';
  const twitterCard = image ? 'summary_large_image' : 'summary';

  const tags = [
    `<meta name="description" content="${description}" />`,
    `<link rel="canonical" href="${canonical}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:type" content="${ogType}" />`,
    `<meta property="og:url" content="${canonical}" />`,
    image ? `<meta property="og:image" content="${image}" />` : '',
    `<meta name="twitter:card" content="${twitterCard}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    image ? `<meta name="twitter:image" content="${image}" />` : '',
  ]
    .filter(Boolean)
    .join('\n    ');

  return html
    .replace(/<title>.*?<\/title>/s, `<title>${title}</title>`)
    .replace('</head>', `    ${tags}\n  </head>`);
}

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

export type PublicArticle = {
  title: string;
  excerpt: string;
  html: string;
  publicShareId: string;
  publishedAt: Date | null;
  updatedAt: Date | null;
};

function jsonLdScript(data: Record<string, unknown>): string {
  // Neutralize </script> and HTML-significant chars inside JSON-LD.
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `<script type="application/ld+json">${json}</script>`;
}

const LANDING_TITLE = 'Cattenbox — Infinite Whiteboard for Creative Thinking';
const LANDING_DESCRIPTION =
  'Infinite whiteboard for creative thinking, AI-powered content generation, and rich text editing.';

export function renderLandingMeta(html: string): string {
  const url = siteUrl();
  let out = injectMeta(html, {
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    canonical: url,
    ogType: 'website',
    ogImage: `${url}/assets/cattenbox-icon.png`,
  });

  const ld = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Cattenbox',
    description: LANDING_DESCRIPTION,
    applicationCategory: 'DesignApplication',
    operatingSystem: 'Web',
    url,
  };

  return out.replace('</head>', `    ${jsonLdScript(ld)}\n  </head>`);
}

export function injectArticleContent(html: string, article: PublicArticle): string {
  const canonical = `${siteUrl()}/public/articles/${article.publicShareId}`;
  let out = injectMeta(html, {
    title: article.title,
    description: article.excerpt,
    canonical,
    ogType: 'article',
  });

  const body = article.html || escapeHtml(article.excerpt);
  out = out.replace(
    '<div id="root"></div>',
    `<div id="root"><article>${body}</article></div>`,
  );

  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.excerpt,
    mainEntityOfPage: canonical,
  };
  if (article.publishedAt) ld.datePublished = article.publishedAt.toISOString();
  if (article.updatedAt) ld.dateModified = article.updatedAt.toISOString();

  return out.replace('</head>', `    ${jsonLdScript(ld)}\n  </head>`);
}

export type SitemapArticle = { publicShareId: string; updatedAt: Date | null };

export function buildSitemap(articles: SitemapArticle[]): string {
  const base = siteUrl();
  const urls: string[] = [`  <url>\n    <loc>${escapeHtml(base)}</loc>\n  </url>`];
  // TODO: paginate when article count exceeds ~50k (sitemap index).
  for (const a of articles) {
    const loc = escapeHtml(`${base}/public/articles/${a.publicShareId}`);
    const lastmod = a.updatedAt ? `\n    <lastmod>${a.updatedAt.toISOString()}</lastmod>` : '';
    urls.push(`  <url>\n    <loc>${loc}</loc>${lastmod}\n  </url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
}

export function buildRobots(): string {
  const disallow = ['/sign-in', '/sign-up', '/board', '/agents', '/assets', '/articles'];
  const lines = [
    'User-agent: *',
    'Allow: /',
    ...disallow.map((p) => `Disallow: ${p}`),
    '',
    `Sitemap: ${siteUrl()}/sitemap.xml`,
  ];
  return lines.join('\n') + '\n';
}
