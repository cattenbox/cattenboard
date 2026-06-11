// Cloudflare Pages Function: injects OG meta tags for public article links
// so social media crawlers see the correct title/description.

interface Env {
  API_ENDPOINT: string;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const SOCIAL_CRAWLERS = /bot|crawl|spider|facebook|twitter|linkedin|slack|discord|telegram|whatsapp/i;

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const userAgent = context.request.headers.get('user-agent') ?? '';

  // Only intercept for social media crawlers; real users get the SPA
  if (!SOCIAL_CRAWLERS.test(userAgent)) {
    return context.next();
  }

  const shareId = context.params.shareId as string;
  const apiEndpoint = context.env.API_ENDPOINT;
  if (!apiEndpoint) {
    return context.next();
  }

  try {
    const res = await fetch(`${apiEndpoint}/public/articles/${encodeURIComponent(shareId)}/meta`);
    if (!res.ok) return context.next();

    const article = (await res.json()) as { title: string; excerpt: string };

    // Fetch the SPA index.html and inject OG tags
    const asset = await context.env.ASSETS.fetch(new URL('/', context.request.url));
    const html = await asset.text();

    const ogTags = `
    <meta property="og:title" content="${escapeHtml(article.title)}" />
    <meta property="og:description" content="${escapeHtml(article.excerpt)}" />
    <meta property="og:type" content="article" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${escapeHtml(article.title)}" />
    <meta name="twitter:description" content="${escapeHtml(article.excerpt)}" />`;

    return new Response(html.replace('</head>', `${ogTags}\n</head>`), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  } catch {
    return context.next();
  }
};
