export const DEFAULT_OG_IMAGE_PATH = '/assets/cattenbox-og.png';

export function siteUrl(): string {
  const railwayOrigin = process.env.RAILWAY_PUBLIC_DOMAIN?.trim()
    ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN.trim()}`
    : '';
  const defaultFallback =
    process.env.NODE_ENV === 'production' ? 'https://cattenbox.com' : 'http://localhost:5173';
  const raw =
    process.env.PUBLIC_SITE_URL ||
    process.env.PUBLIC_APP_URL ||
    railwayOrigin ||
    process.env.OPENROUTER_SITE_URL ||
    defaultFallback;
  return raw.replace(/\/+$/, '');
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function stripExistingSeoTags(html: string): string {
  return html
    .replace(/\s*<meta\s+name=["']description["'][^>]*\/?>/gi, '')
    .replace(/\s*<link\s+rel=["']canonical["'][^>]*\/?>/gi, '')
    .replace(
      /\s*<meta\s+property=["']og:(?:title|description|type|url|image|image:width|image:height)["'][^>]*\/?>/gi,
      '',
    )
    .replace(/\s*<meta\s+name=["']twitter:(?:card|title|description|image)["'][^>]*\/?>/gi, '');
}

export function sanitizeServerArticleHtml(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed|form|meta|link|base)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|form|meta|link|base)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /(\s+(?:href|src|xlink:href)\s*=\s*["'])\s*(?:javascript:|vbscript:|data:text\/html)[^"']*(["'])/gi,
      '$1#$2',
    );
}

export type SeoMeta = {
  title: string;
  description: string;
  canonical: string;
  ogType?: string;
  ogImage?: string;
  pageTitle?: string;
};

export function injectMeta(html: string, meta: SeoMeta): string {
  const title = escapeHtml(meta.title);
  const pageTitle = escapeHtml(meta.pageTitle ?? meta.title);
  const description = escapeHtml(meta.description);
  const canonical = escapeHtml(meta.canonical);
  const ogType = escapeHtml(meta.ogType ?? 'website');
  const image = meta.ogImage ? escapeHtml(meta.ogImage) : '';
  const isWideOgCard = Boolean(meta.ogImage && meta.ogImage.endsWith(DEFAULT_OG_IMAGE_PATH));
  const twitterCard = image ? 'summary_large_image' : 'summary';

  const tags = [
    `<meta name="description" content="${description}" />`,
    `<link rel="canonical" href="${canonical}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:type" content="${ogType}" />`,
    `<meta property="og:url" content="${canonical}" />`,
    image ? `<meta property="og:image" content="${image}" />` : '',
    isWideOgCard ? `<meta property="og:image:width" content="1200" />` : '',
    isWideOgCard ? `<meta property="og:image:height" content="630" />` : '',
    `<meta name="twitter:card" content="${twitterCard}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    image ? `<meta name="twitter:image" content="${image}" />` : '',
  ]
    .filter(Boolean)
    .join('\n    ');

  return stripExistingSeoTags(html)
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${pageTitle}</title>`)
    .replace('</head>', `    ${tags}\n  </head>`);
}

export function renderPublicArticleHtml(
  baseHtml: string,
  article: { title: string; excerpt: string; publicShareId: string },
): string {
  const rawTitle = article.title || 'Untitled article';
  const base = siteUrl();
  return injectMeta(baseHtml, {
    title: rawTitle,
    pageTitle: `${rawTitle} — Cattenbox`,
    description: article.excerpt || '',
    canonical: `${base}/public/articles/${article.publicShareId}`,
    ogType: 'article',
    ogImage: `${base}${DEFAULT_OG_IMAGE_PATH}`,
  });
}

export function renderPublicBoardHtml(
  baseHtml: string,
  board: { name: string; publicShareId: string },
): string {
  const rawTitle = board.name || 'Shared Whiteboard';
  const base = siteUrl();
  return injectMeta(baseHtml, {
    title: rawTitle,
    pageTitle: `${rawTitle} — Cattenbox`,
    description: LANDING_DESCRIPTION,
    canonical: `${base}/public/boards/${board.publicShareId}`,
    ogType: 'website',
    ogImage: `${base}${DEFAULT_OG_IMAGE_PATH}`,
  });
}

export type PublicArticle = {
  title: string;
  excerpt: string;
  html?: string;
  publicShareId: string;
  publishedAt?: Date | null;
  updatedAt?: Date | null;
};

function jsonLdScript(data: Record<string, unknown>): string {
  // Neutralize </script> and HTML-significant chars inside JSON-LD.
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `<script type="application/ld+json">${json}</script>`;
}

export const LANDING_TITLE = 'Cattenbox — Infinite Whiteboard for Creative Thinking';
export const LANDING_DESCRIPTION =
  'Open-source infinite canvas where boards and long-form docs link both ways — with real-time collaboration, built-in AI, and draft-reviewed MCP agent drawing.';

export function renderLandingMeta(html: string): string {
  const url = siteUrl();
  const out = injectMeta(html, {
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    canonical: url,
    ogType: 'website',
    ogImage: `${url}${DEFAULT_OG_IMAGE_PATH}`,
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
  const base = siteUrl();
  const canonical = `${base}/public/articles/${article.publicShareId}`;
  const rawTitle = article.title || 'Untitled article';
  let out = injectMeta(html, {
    title: rawTitle,
    description: article.excerpt || '',
    canonical,
    ogType: 'article',
    ogImage: `${base}${DEFAULT_OG_IMAGE_PATH}`,
  });

  const sanitizedHtml = article.html ? sanitizeServerArticleHtml(article.html) : '';
  const body = sanitizedHtml || escapeHtml(article.excerpt || '');
  out = out.replace(
    '<div id="root"></div>',
    `<div id="root"><article>${body}</article></div>`,
  );

  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: rawTitle,
    description: article.excerpt || '',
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
  const disallow = ['/sign-in', '/sign-up', '/app', '/board', '/boards', '/agents', '/assets', '/articles'];
  const lines = [
    'User-agent: *',
    'Allow: /',
    ...disallow.map((p) => `Disallow: ${p}`),
    '',
    `Sitemap: ${siteUrl()}/sitemap.xml`,
  ];
  return lines.join('\n') + '\n';
}
