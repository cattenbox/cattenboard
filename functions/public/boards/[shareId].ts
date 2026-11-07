// Cloudflare Pages Function: injects OG meta tags for public board links
// so social media crawlers see the board title.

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
  if (!SOCIAL_CRAWLERS.test(userAgent)) {
    return context.next();
  }

  const shareId = context.params.shareId as string;
  const apiEndpoint = context.env.API_ENDPOINT;
  if (!apiEndpoint) {
    return context.next();
  }

  try {
    const res = await fetch(`${apiEndpoint}/public/boards/${encodeURIComponent(shareId)}/meta`);
    if (!res.ok) return context.next();

    const board = (await res.json()) as { title: string };
    const asset = await context.env.ASSETS.fetch(new URL('/', context.request.url));
    const html = await asset.text();

    const ogTags = `
    <meta property="og:title" content="${escapeHtml(board.title)}" />
    <meta property="og:type" content="website" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${escapeHtml(board.title)}" />`;

    return new Response(html.replace('</head>', `${ogTags}\n</head>`), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  } catch {
    return context.next();
  }
};
