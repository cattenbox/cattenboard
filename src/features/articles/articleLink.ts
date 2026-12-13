export type NormalizedLink = { kind: 'remove' } | { kind: 'set'; href: string } | { kind: 'invalid' };

const allowedProtocols = new Set(['http:', 'https:', 'mailto:']);
// A scheme is `name:` not followed by a digit, so `example.com:8080` is a host with a port.
const schemePattern = /^[a-z][a-z0-9+.-]*:(?!\d)/i;

export function normalizeLinkUrl(input: string): NormalizedLink {
  const trimmed = input.trim();
  if (!trimmed) return { kind: 'remove' };

  const href = schemePattern.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(href);
    if (!allowedProtocols.has(url.protocol)) return { kind: 'invalid' };
    if (url.protocol !== 'mailto:' && url.hostname !== 'localhost' && !url.hostname.includes('.')) return { kind: 'invalid' };
    return { kind: 'set', href };
  } catch {
    return { kind: 'invalid' };
  }
}

export function boardFromArticle(
  boardId: string,
  source: { boardId?: string; owner?: string; share?: string },
) {
  const search = source.boardId === boardId
    ? { owner: source.owner, share: source.share }
    : {};
  return { to: '/boards/$boardId' as const, params: { boardId }, search };
}
