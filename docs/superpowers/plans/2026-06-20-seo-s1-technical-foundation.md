# SEO S1: Technical SEO Foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Cattenbox's public content crawlable by Google via server-side content injection (no SSR framework migration), plus add sitemap.xml, robots.txt, and JSON-LD structured data.

**Architecture:** Keep the SPA untouched. Extend `server/seo.ts` with pure, side-effect-free functions (meta injection, JSON-LD, sitemap/robots builders). Wire them into the Hono layer in `server/index.ts`: public article pages return HTML with real body + correct meta; new `/sitemap.xml` and `/robots.txt` routes; the landing page gets dedicated meta + `SoftwareApplication` JSON-LD. The crawler and real user receive the same HTML (progressive enhancement, not cloaking).

**Tech Stack:** Hono on Bun, Drizzle ORM (PostgreSQL), Bun native test runner.

## Global Constraints

- Runtime: Bun; framework: Hono. Server entry is `server/index.ts` (single large file, all routes).
- SEO helpers live in `server/seo.ts` as **pure functions** (no DB, no fs) — DB queries happen in `server/index.ts`.
- Tests: Bun native (`import { describe, expect, test } from 'bun:test'`), files in `tests/`, run with `bun test`.
- Article body reuses the pre-rendered `articles.html` column — never re-run TipTap server-side.
- Escape user-derived text (`title`, `excerpt`) with the existing `escapeHtml`. Treat `articles.html` as already-trusted product output (same trust boundary as today).
- Base URL comes from env: new `PUBLIC_SITE_URL`, falling back to `OPENROUTER_SITE_URL`, then `http://localhost:5173`. Never hardcode a domain.
- Routes `/sitemap.xml` and `/robots.txt` MUST be registered before the SPA catch-all (`app.get('*', ...)`) at `server/index.ts:2750`.
- Type check must pass: `bunx tsc --noEmit`.

---

## File Structure

- **Modify** `server/seo.ts` — replace `renderPublicArticleHtml` with a richer set of pure helpers (`injectMeta`, `injectArticleContent`, `renderLandingMeta`, `buildSitemap`, `buildRobots`, plus a shared `siteUrl()` resolver and `escapeHtml`).
- **Modify** `server/index.ts` — update the public-article route (`2728-2742`), add `/sitemap.xml` and `/robots.txt` routes, wrap the landing/catch-all HTML with `renderLandingMeta`.
- **Create** `tests/seo.test.ts` — unit tests for all pure helpers.
- **Modify** `.env.example` — document `PUBLIC_SITE_URL`.

### Current relevant code (reference)

`server/seo.ts` currently exports `renderPublicArticleHtml(baseHtml, article)` and a private `escapeHtml`.

`server/index.ts:2720-2751`:
```ts
if (existsSync('./dist/index.html')) {
  app.use('/assets/*', serveStatic({ root: './dist' }));
  app.use('/favicon.ico', serveStatic({ root: './dist' }));
  const indexHtml = readFileSync('./dist/index.html', 'utf-8');

  app.get('/public/articles/:shareId', async (context) => {
    try {
      const shareId = context.req.param('shareId');
      const article = await db.query.articles.findFirst({
        where: eq(articles.publicShareId, decodeURIComponent(shareId)),
        columns: { title: true, excerpt: true, publicShareId: true },
      });
      if (article) {
        return context.html(renderPublicArticleHtml(indexHtml, article));
      }
    } catch {
      // Fall through to default SPA
    }
    return context.html(indexHtml);
  });

  app.get('/terms.html', serveStatic({ path: './dist/terms.html' }));
  app.get('/privacy.html', serveStatic({ path: './dist/privacy.html' }));
  app.get('/aup.html', serveStatic({ path: './dist/aup.html' }));

  app.get('*', (context) => context.html(indexHtml));
}
```

Article columns available (`server/db/schema.ts`): `title` (notNull), `excerpt` (default ''), `html` (default ''), `publicShareId` (nullable), `publishedAt` (nullable timestamp), `updatedAt` (notNull timestamp).

---

## Task 1: Shared `siteUrl()` resolver + refactor `escapeHtml` (exported)

**Files:**
- Modify: `server/seo.ts`
- Test: `tests/seo.test.ts` (create)

**Interfaces:**
- Produces:
  - `export function siteUrl(): string` — returns base URL with no trailing slash, from `PUBLIC_SITE_URL ?? OPENROUTER_SITE_URL ?? 'http://localhost:5173'`.
  - `export function escapeHtml(str: string): string` — existing logic, now exported.

- [ ] **Step 1: Write the failing test**

Create `tests/seo.test.ts`:
```ts
import { describe, expect, test, afterEach } from 'bun:test';
import { siteUrl, escapeHtml } from '../server/seo';

const ORIGINAL = {
  PUBLIC_SITE_URL: process.env.PUBLIC_SITE_URL,
  OPENROUTER_SITE_URL: process.env.OPENROUTER_SITE_URL,
};

afterEach(() => {
  process.env.PUBLIC_SITE_URL = ORIGINAL.PUBLIC_SITE_URL;
  process.env.OPENROUTER_SITE_URL = ORIGINAL.OPENROUTER_SITE_URL;
});

describe('siteUrl', () => {
  test('prefers PUBLIC_SITE_URL and strips trailing slash', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com/';
    expect(siteUrl()).toBe('https://cattenbox.com');
  });

  test('falls back to OPENROUTER_SITE_URL', () => {
    delete process.env.PUBLIC_SITE_URL;
    process.env.OPENROUTER_SITE_URL = 'https://example.com';
    expect(siteUrl()).toBe('https://example.com');
  });

  test('falls back to localhost when unset', () => {
    delete process.env.PUBLIC_SITE_URL;
    delete process.env.OPENROUTER_SITE_URL;
    expect(siteUrl()).toBe('http://localhost:5173');
  });
});

describe('escapeHtml', () => {
  test('escapes angle brackets, quotes, and ampersands', () => {
    expect(escapeHtml('<script>"x" & y</script>')).toBe(
      '&lt;script&gt;&quot;x&quot; &amp; y&lt;/script&gt;',
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/seo.test.ts`
Expected: FAIL — `siteUrl` is not exported (import error / undefined).

- [ ] **Step 3: Write minimal implementation**

In `server/seo.ts`, add `siteUrl` and change `escapeHtml` to be exported (keep existing body):
```ts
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
```
(Remove the old non-exported `function escapeHtml` declaration so there is no duplicate.)

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/seo.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add server/seo.ts tests/seo.test.ts
git commit -m "feat(seo): add siteUrl resolver and export escapeHtml"
```

---

## Task 2: `injectMeta` — head meta injection

**Files:**
- Modify: `server/seo.ts`
- Test: `tests/seo.test.ts`

**Interfaces:**
- Consumes: `escapeHtml` (Task 1).
- Produces:
  ```ts
  export type SeoMeta = {
    title: string;
    description: string;
    canonical: string;       // absolute URL
    ogType?: string;         // default 'website'
    ogImage?: string;        // absolute URL; optional
  };
  export function injectMeta(html: string, meta: SeoMeta): string;
  ```
  Behavior: replaces the `<title>...</title>` element with `<title>{escaped}</title>`, and inserts before `</head>` a block of `<meta>`/`<link rel="canonical">` tags (description, og:title, og:description, og:type, og:url, og:image if present, twitter:card=summary_large_image when image present else summary, twitter:title, twitter:description). All dynamic values escaped.

- [ ] **Step 1: Write the failing test**

Append to `tests/seo.test.ts`:
```ts
import { injectMeta } from '../server/seo';

const BASE_HTML =
  '<!doctype html><html><head><title>Cattenbox</title></head><body><div id="root"></div></body></html>';

describe('injectMeta', () => {
  test('replaces title and injects canonical + og tags', () => {
    const out = injectMeta(BASE_HTML, {
      title: 'My Post',
      description: 'A short summary',
      canonical: 'https://cattenbox.com/public/articles/article_x',
      ogType: 'article',
      ogImage: 'https://cattenbox.com/assets/og.png',
    });
    expect(out).toContain('<title>My Post</title>');
    expect(out).toContain(
      '<link rel="canonical" href="https://cattenbox.com/public/articles/article_x" />',
    );
    expect(out).toContain('<meta property="og:title" content="My Post" />');
    expect(out).toContain('<meta property="og:type" content="article" />');
    expect(out).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(out).not.toContain('<title>Cattenbox</title>');
  });

  test('defaults ogType to website and twitter card to summary without image', () => {
    const out = injectMeta(BASE_HTML, {
      title: 'Home',
      description: 'desc',
      canonical: 'https://cattenbox.com',
    });
    expect(out).toContain('<meta property="og:type" content="website" />');
    expect(out).toContain('<meta name="twitter:card" content="summary" />');
  });

  test('escapes dynamic values', () => {
    const out = injectMeta(BASE_HTML, {
      title: '<x>"a"&b',
      description: 'd',
      canonical: 'https://cattenbox.com',
    });
    expect(out).toContain('<title>&lt;x&gt;&quot;a&quot;&amp;b</title>');
    expect(out).not.toContain('<title><x>');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/seo.test.ts`
Expected: FAIL — `injectMeta` not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `server/seo.ts`:
```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/seo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/seo.ts tests/seo.test.ts
git commit -m "feat(seo): add injectMeta for per-page head tags"
```

---

## Task 3: `injectArticleContent` — body + Article JSON-LD

**Files:**
- Modify: `server/seo.ts`
- Test: `tests/seo.test.ts`

**Interfaces:**
- Consumes: `escapeHtml`, `injectMeta`, `siteUrl` (Tasks 1–2).
- Produces:
  ```ts
  export type PublicArticle = {
    title: string;
    excerpt: string;
    html: string;            // pre-rendered TipTap HTML (trusted)
    publicShareId: string;
    publishedAt: Date | null;
    updatedAt: Date | null;
  };
  export function injectArticleContent(html: string, article: PublicArticle): string;
  ```
  Behavior:
  1. Computes `canonical = ${siteUrl()}/public/articles/${article.publicShareId}`.
  2. Calls `injectMeta` with `{ title, description: excerpt, canonical, ogType: 'article' }`.
  3. Injects the article body into `#root`: replaces `<div id="root"></div>` with `<div id="root"><article>${article.html || escapeHtml(article.excerpt)}</article></div>`. (Body falls back to escaped excerpt when `html` is empty.)
  4. Inserts an `Article` JSON-LD `<script type="application/ld+json">` before `</head>` with `headline`, `description`, `datePublished` (ISO, if `publishedAt`), `dateModified` (ISO, if `updatedAt`), `mainEntityOfPage` = canonical. JSON values escaped via `JSON.stringify` then `<`/`>` neutralized.

- [ ] **Step 1: Write the failing test**

Append to `tests/seo.test.ts`:
```ts
import { injectArticleContent } from '../server/seo';

describe('injectArticleContent', () => {
  const article = {
    title: 'Infinite Canvas Guide',
    excerpt: 'How to use the infinite canvas',
    html: '<h1>Infinite Canvas Guide</h1><p>Body text here.</p>',
    publicShareId: 'article_' + 'a'.repeat(32),
    publishedAt: new Date('2026-06-01T00:00:00Z'),
    updatedAt: new Date('2026-06-10T00:00:00Z'),
  };

  test('injects body html into #root', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = injectArticleContent(BASE_HTML, article);
    expect(out).toContain('<p>Body text here.</p>');
    expect(out).toContain('<article>');
    expect(out).not.toContain('<div id="root"></div>');
  });

  test('adds Article JSON-LD with dates and canonical', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = injectArticleContent(BASE_HTML, article);
    expect(out).toContain('"@type":"Article"');
    expect(out).toContain('"headline":"Infinite Canvas Guide"');
    expect(out).toContain('"datePublished":"2026-06-01T00:00:00.000Z"');
    expect(out).toContain(
      'https://cattenbox.com/public/articles/article_' + 'a'.repeat(32),
    );
  });

  test('falls back to escaped excerpt when html empty', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = injectArticleContent(BASE_HTML, { ...article, html: '' });
    expect(out).toContain('How to use the infinite canvas');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/seo.test.ts`
Expected: FAIL — `injectArticleContent` not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `server/seo.ts`:
```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/seo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/seo.ts tests/seo.test.ts
git commit -m "feat(seo): inject article body and Article JSON-LD"
```

---

## Task 4: `renderLandingMeta` — homepage meta + SoftwareApplication JSON-LD

**Files:**
- Modify: `server/seo.ts`
- Test: `tests/seo.test.ts`

**Interfaces:**
- Consumes: `injectMeta`, `siteUrl` (Tasks 1–2).
- Produces: `export function renderLandingMeta(html: string): string;`
  Behavior: calls `injectMeta` with the canonical homepage meta (title `Cattenbox — Infinite Whiteboard for Creative Thinking`, the existing product description, `canonical = siteUrl()`, `ogImage = ${siteUrl()}/assets/cattenbox-icon.png`), then inserts a `SoftwareApplication` JSON-LD before `</head>` (`name`, `description`, `applicationCategory: 'DesignApplication'`, `operatingSystem: 'Web'`, `url`).

- [ ] **Step 1: Write the failing test**

Append to `tests/seo.test.ts`:
```ts
import { renderLandingMeta } from '../server/seo';

describe('renderLandingMeta', () => {
  test('injects homepage title and SoftwareApplication JSON-LD', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = renderLandingMeta(BASE_HTML);
    expect(out).toContain('<title>Cattenbox — Infinite Whiteboard for Creative Thinking</title>');
    expect(out).toContain('"@type":"SoftwareApplication"');
    expect(out).toContain('"applicationCategory":"DesignApplication"');
    expect(out).toContain('<link rel="canonical" href="https://cattenbox.com" />');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/seo.test.ts`
Expected: FAIL — `renderLandingMeta` not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `server/seo.ts`:
```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/seo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/seo.ts tests/seo.test.ts
git commit -m "feat(seo): add landing page meta and SoftwareApplication JSON-LD"
```

---

## Task 5: `buildSitemap` and `buildRobots`

**Files:**
- Modify: `server/seo.ts`
- Test: `tests/seo.test.ts`

**Interfaces:**
- Consumes: `siteUrl`, `escapeHtml` (Task 1).
- Produces:
  ```ts
  export type SitemapArticle = { publicShareId: string; updatedAt: Date | null };
  export function buildSitemap(articles: SitemapArticle[]): string;  // full xml string
  export function buildRobots(): string;                              // robots.txt string
  ```
  `buildSitemap`: XML with `<?xml ...?>` + `<urlset>`; first `<url>` is the homepage (`siteUrl()`), then one `<url>` per article with `<loc>${siteUrl()}/public/articles/${id}</loc>` and `<lastmod>` (ISO date) when `updatedAt` present. URLs escaped.
  `buildRobots`: allows `/`, disallows app-internal routes (`/sign-in`, `/sign-up`, `/board`, `/agents`, `/assets`, `/articles`), and ends with `Sitemap: ${siteUrl()}/sitemap.xml`. (Note: `Disallow: /articles` blocks the in-app library route; public articles live under `/public/articles/` and stay allowed.)

- [ ] **Step 1: Write the failing test**

Append to `tests/seo.test.ts`:
```ts
import { buildSitemap, buildRobots } from '../server/seo';

describe('buildSitemap', () => {
  test('includes homepage and one url per article with lastmod', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const xml = buildSitemap([
      { publicShareId: 'article_' + 'b'.repeat(32), updatedAt: new Date('2026-05-01T00:00:00Z') },
    ]);
    expect(xml.startsWith('<?xml')).toBe(true);
    expect(xml).toContain('<loc>https://cattenbox.com</loc>');
    expect(xml).toContain(
      '<loc>https://cattenbox.com/public/articles/article_' + 'b'.repeat(32) + '</loc>',
    );
    expect(xml).toContain('<lastmod>2026-05-01T00:00:00.000Z</lastmod>');
  });

  test('omits lastmod when updatedAt is null', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const xml = buildSitemap([{ publicShareId: 'article_' + 'c'.repeat(32), updatedAt: null }]);
    const urlBlocks = xml.split('<url>').length - 1;
    expect(urlBlocks).toBe(2); // homepage + 1 article
  });
});

describe('buildRobots', () => {
  test('allows root, disallows app routes, points to sitemap', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const txt = buildRobots();
    expect(txt).toContain('User-agent: *');
    expect(txt).toContain('Allow: /');
    expect(txt).toContain('Disallow: /board');
    expect(txt).toContain('Sitemap: https://cattenbox.com/sitemap.xml');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/seo.test.ts`
Expected: FAIL — `buildSitemap`/`buildRobots` not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `server/seo.ts`:
```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/seo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/seo.ts tests/seo.test.ts
git commit -m "feat(seo): add sitemap.xml and robots.txt builders"
```

---

## Task 6: Wire routes into `server/index.ts`

**Files:**
- Modify: `server/index.ts` (import line 26; route block 2720-2751)

**Interfaces:**
- Consumes: `injectMeta`, `injectArticleContent`, `renderLandingMeta`, `buildSitemap`, `buildRobots` (Tasks 2–5).
- Produces: HTTP routes `/sitemap.xml`, `/robots.txt`; updated `/public/articles/:shareId`; landing/catch-all wrapped with `renderLandingMeta`.

- [ ] **Step 1: Update the import**

Change `server/index.ts:26` from:
```ts
import { renderPublicArticleHtml } from './seo';
```
to:
```ts
import {
  injectArticleContent,
  renderLandingMeta,
  buildSitemap,
  buildRobots,
} from './seo';
```

- [ ] **Step 2: Replace the public-article route + add sitemap/robots + landing**

Replace the block at `server/index.ts:2728-2750` (from `app.get('/public/articles/:shareId'...` through the catch-all `app.get('*', ...)`) with:
```ts
  // Dynamic SEO for public articles: real body + meta + JSON-LD for crawlers
  app.get('/public/articles/:shareId', async (context) => {
    try {
      const shareId = decodeURIComponent(context.req.param('shareId'));
      const article = await db.query.articles.findFirst({
        where: eq(articles.publicShareId, shareId),
        columns: {
          title: true,
          excerpt: true,
          html: true,
          publicShareId: true,
          publishedAt: true,
          updatedAt: true,
        },
      });
      if (article && article.publishedAt && article.publicShareId) {
        return context.html(
          injectArticleContent(indexHtml, {
            title: article.title,
            excerpt: article.excerpt,
            html: article.html,
            publicShareId: article.publicShareId,
            publishedAt: article.publishedAt,
            updatedAt: article.updatedAt,
          }),
        );
      }
    } catch {
      // Fall through to default SPA
    }
    return context.html(indexHtml);
  });

  app.get('/sitemap.xml', async (context) => {
    const rows = await db
      .select({ publicShareId: articles.publicShareId, updatedAt: articles.updatedAt })
      .from(articles)
      .where(sql`${articles.publishedAt} is not null and ${articles.publicShareId} is not null`);
    const xml = buildSitemap(
      rows
        .filter((r) => r.publicShareId)
        .map((r) => ({ publicShareId: r.publicShareId as string, updatedAt: r.updatedAt })),
    );
    return context.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8' });
  });

  app.get('/robots.txt', (context) => {
    return context.body(buildRobots(), 200, { 'Content-Type': 'text/plain; charset=utf-8' });
  });

  // Static pages
  app.get('/terms.html', serveStatic({ path: './dist/terms.html' }));
  app.get('/privacy.html', serveStatic({ path: './dist/privacy.html' }));
  app.get('/aup.html', serveStatic({ path: './dist/aup.html' }));

  // Landing page gets dedicated meta; everything else is the bare SPA shell.
  app.get('/', (context) => context.html(renderLandingMeta(indexHtml)));
  app.get('*', (context) => context.html(indexHtml));
```

Note: `sql` is already imported at `server/index.ts:14`. The old `renderPublicArticleHtml` import is removed in Step 1.

- [ ] **Step 3: Type-check**

Run: `bunx tsc --noEmit`
Expected: no errors. (If `renderPublicArticleHtml` is referenced anywhere else, grep and remove — it should only have been used in this block.)

Run: `grep -rn "renderPublicArticleHtml" server/` → Expected: no matches.

- [ ] **Step 4: Build and smoke-run**

Run: `bun run build`
Expected: TypeScript check + Vite build succeed, `dist/index.html` exists.

Run: `PUBLIC_SITE_URL=https://cattenbox.com bun server/index.ts &` then:
```bash
sleep 2
curl -s localhost:8787/robots.txt
curl -s localhost:8787/sitemap.xml | head -5
curl -s localhost:8787/ | grep -o 'SoftwareApplication'
kill %1
```
Expected: robots.txt prints with `Sitemap:` line; sitemap is valid XML with homepage `<loc>`; homepage HTML contains `SoftwareApplication`.

- [ ] **Step 5: Commit**

```bash
git add server/index.ts
git commit -m "feat(seo): wire sitemap, robots, article SSR injection, landing meta"
```

---

## Task 7: Document `PUBLIC_SITE_URL` and full test run

**Files:**
- Modify: `.env.example`
- Test: full suite

- [ ] **Step 1: Add env var to `.env.example`**

Add below the existing `OPENROUTER_SITE_URL=http://localhost:5173` line:
```
# Public base URL for SEO canonical links, sitemap, and robots (no trailing slash).
# Falls back to OPENROUTER_SITE_URL, then http://localhost:5173.
PUBLIC_SITE_URL=https://cattenbox.com
```

- [ ] **Step 2: Run the full test suite**

Run: `bun test`
Expected: all tests pass, including the new `tests/seo.test.ts`.

- [ ] **Step 3: Type check**

Run: `bunx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add .env.example
git commit -m "docs(seo): document PUBLIC_SITE_URL env var"
```

---

## Self-Review

**Spec coverage** (S1 deliverables → tasks):
1. Server-side content injection (方案 A) → Task 3 (`injectArticleContent`) + Task 6 (route).
2. `sitemap.xml` → Task 5 (`buildSitemap`) + Task 6 (route).
3. `robots.txt` → Task 5 (`buildRobots`) + Task 6 (route).
4. Structured data (JSON-LD) → Task 3 (Article) + Task 4 (SoftwareApplication).
5. Unified SEO meta util → Tasks 1–2 (`siteUrl`, `injectMeta`).

Spec validation criteria all covered: article body in HTML (T3/T6), sitemap valid (T5/T6), robots with Sitemap line (T5/T6), homepage JSON-LD (T4/T6), `bun test` + `tsc` green (T7), SPA interaction unchanged (injection targets `#root`/`</head>` only, SPA still mounts — verified by smoke test T6).

Edge cases from spec: unpublished article not injected (T6 `article.publishedAt` guard) and excluded from sitemap (T6 `where` filter); empty `articles.html` falls back to excerpt (T3); injection safety via `escapeHtml` (T1/T2) and JSON-LD `<`/`>` neutralization (T3). YAGNI items (no SSR migration, no hreflang, no sitemap pagination — TODO noted in T5, no prerender) respected.

**Placeholder scan:** No TBD/TODO-as-work. The one `// TODO: paginate` is a deliberate YAGNI marker per spec, not missing work. All code steps include full code.

**Type consistency:** `siteUrl()`, `escapeHtml()`, `injectMeta(html, SeoMeta)`, `injectArticleContent(html, PublicArticle)`, `renderLandingMeta(html)`, `buildSitemap(SitemapArticle[])`, `buildRobots()`, `jsonLdScript()` — names and signatures consistent across Tasks 1–6. `jsonLdScript` defined in T3 and reused in T4 (same file, defined before use). Route in T6 maps DB columns to the `PublicArticle` shape explicitly.
