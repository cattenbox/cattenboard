import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

export type LookupEntry = { address: string; family?: number } | string;
export type DnsLookupFn = (hostname: string) => Promise<LookupEntry[]>;

const ALLOWED_PORTS = new Set(['', '80', '443']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const BLOCKED_EXACT_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'broadcasthost',
  'metadata',
  'metadata.google.internal',
  'instance-data',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
];

function isBlockedIpv4Octets(a: number, b: number, c: number, _d: number): boolean {
  // 0.0.0.0/8 ("this" network)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (Carrier-grade NAT / cloud internal)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (Link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 (TEST-NET documentation)
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  // 192.168.0.0/16 (RFC1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (Benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (Multicast 224..239 and Reserved/Broadcast 240..255)
  if (a >= 224) return true;

  return false;
}

function isBlockedIpv4Words(hi: number, lo: number): boolean {
  return isBlockedIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return null;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return parts as [number, number, number, number];
}

function parseIpv6Groups(ip: string): number[] | null {
  let normalized = ip.toLowerCase();

  // Handle trailing dotted-quad IPv4 inside IPv6 (e.g. ::ffff:127.0.0.1)
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1);
    const octets = parseIpv4Octets(ipv4Part);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const values: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      values.push(Number.parseInt(token, 16));
    }
    return values;
  };

  if (doubleColonParts.length === 2) {
    const left = parseSide(doubleColonParts[0]);
    const right = parseSide(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    return [...left, ...Array.from({ length: missing }, () => 0), ...right];
  }

  const groups = parseSide(normalized);
  if (!groups || groups.length !== 8) return null;
  return groups;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  if (typeof rawIp !== 'string') return true;
  let ip = rawIp.trim();
  if (!ip) return true;

  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }

  // Any IPv6 zone identifier (e.g. fe80::1%eth0) refers to a local interface.
  if (ip.includes('%')) return true;

  const family = isIP(ip);
  if (family === 4) {
    const octets = parseIpv4Octets(ip);
    if (!octets) return true;
    return isBlockedIpv4Octets(octets[0], octets[1], octets[2], octets[3]);
  }

  if (family === 6) {
    const g = parseIpv6Groups(ip);
    if (!g) return true;

    const allZeroPrefix6 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
    // ::/128 unspecified or ::1/128 loopback or ::/96 IPv4-compatible
    if (allZeroPrefix6) {
      if (g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
      return isBlockedIpv4Words(g[6], g[7]);
    }

    // ::ffff:0:0/96 IPv4-mapped IPv6
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
      return isBlockedIpv4Words(g[6], g[7]);
    }

    // ::ffff:0:0:0/96 IPv4-translated IPv6
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
      return isBlockedIpv4Words(g[6], g[7]);
    }

    // 64:ff9b::/96 and 64:ff9b:1::/48 NAT64
    if (g[0] === 0x0064 && g[1] === 0xff9b) {
      return isBlockedIpv4Words(g[6], g[7]);
    }

    // 2002::/16 6to4
    if (g[0] === 0x2002) {
      return isBlockedIpv4Words(g[1], g[2]);
    }

    // fc00::/7 Unique local (fc00:: - fdff::)
    if ((g[0] & 0xfe00) === 0xfc00) return true;

    // fe80::/10 Link-local
    if ((g[0] & 0xffc0) === 0xfe80) return true;

    // fec0::/10 Deprecated site-local
    if ((g[0] & 0xffc0) === 0xfec0) return true;

    // ff00::/8 Multicast
    if ((g[0] & 0xff00) === 0xff00) return true;

    // 2001:db8::/32 Documentation
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;

    return false;
  }

  return true;
}

export function isBlockedHostname(rawHostname: string): boolean {
  const hostname = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!hostname) return true;
  if (BLOCKED_EXACT_HOSTNAMES.has(hostname)) return true;
  if (BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;
  return false;
}

export function validateSafeUrlFormat(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new UnsafeUrlError('URL is required');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new UnsafeUrlError('Invalid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeUrlError('Only http and https URLs are allowed');
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeUrlError('URL credentials are not allowed');
  }

  if (!ALLOWED_PORTS.has(parsed.port)) {
    throw new UnsafeUrlError('Non-standard URL port is not allowed');
  }

  const rawHost = parsed.hostname;
  const unbracketedHost = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;

  if (isBlockedHostname(unbracketedHost)) {
    throw new UnsafeUrlError('Private or local hostnames are not allowed');
  }

  if (isIP(unbracketedHost) !== 0) {
    if (isBlockedIpAddress(unbracketedHost)) {
      throw new UnsafeUrlError('Blocked IP address');
    }
  }

  return parsed;
}

const defaultLookupFn: DnsLookupFn = async (hostname) => {
  return dnsLookup(hostname, { all: true, verbatim: true });
};

export async function resolveSafeUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultLookupFn,
): Promise<{ url: URL; addresses: string[] }> {
  const url = validateSafeUrlFormat(rawUrl);
  const rawHost = url.hostname;
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;

  if (isIP(host) !== 0) {
    if (isBlockedIpAddress(host)) {
      throw new UnsafeUrlError('Blocked IP address');
    }
    return { url, addresses: [host] };
  }

  let entries: LookupEntry[];
  try {
    entries = await lookupFn(host);
  } catch {
    throw new UnsafeUrlError('Failed to resolve hostname');
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    throw new UnsafeUrlError('Hostname did not resolve to any IP address');
  }

  const addresses = entries.map((entry) => (typeof entry === 'string' ? entry : entry.address));
  for (const address of addresses) {
    if (isBlockedIpAddress(address)) {
      throw new UnsafeUrlError('Blocked IP address');
    }
  }

  return { url, addresses };
}

export type SafeFetchOptions = {
  maxRedirects?: number;
  timeoutMs?: number;
  maxBytes?: number;
  lookupFn?: DnsLookupFn;
  fetchFn?: typeof fetch;
};

export type SafeFetchResult = {
  finalUrl: string;
  status: number;
  contentType: string;
  bodyText: string;
  truncated: boolean;
};

async function readResponseTextCapped(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) {
    return { text: '', truncated: false };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBytes - totalBytes;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        truncated = value.byteLength > remaining;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return {
    text: new TextDecoder('utf-8', { fatal: false }).decode(combined),
    truncated,
  };
}

export async function fetchSafeUrl(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 4_000;
  const maxBytes = options.maxBytes ?? 512 * 1024;
  const lookupFn = options.lookupFn ?? defaultLookupFn;
  const fetchFn = options.fetchFn ?? fetch;

  const deadline = Date.now() + timeoutMs;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const { url: validatedUrl } = await resolveSafeUrl(currentUrl, lookupFn);
    const remainingMs = Math.max(100, deadline - Date.now());

    const response = await fetchFn(validatedUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(remainingMs),
      headers: {
        'User-Agent': 'CattenboxUnfurl/1.0 (+https://cattenbox.com)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.2',
      },
    });

    if (REDIRECT_STATUSES.has(response.status)) {
      await response.body?.cancel().catch(() => {});
      if (hop >= maxRedirects) {
        throw new UnsafeUrlError('Too many redirects');
      }
      const location = response.headers.get('location');
      if (!location) {
        throw new UnsafeUrlError('Redirect response missing Location header');
      }
      currentUrl = new URL(location, validatedUrl).toString();
      continue;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isHtmlOrText =
      !contentType ||
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml') ||
      contentType.includes('text/plain');

    if (!isHtmlOrText) {
      await response.body?.cancel().catch(() => {});
      return {
        finalUrl: validatedUrl.toString(),
        status: response.status,
        contentType,
        bodyText: '',
        truncated: false,
      };
    }

    const { text, truncated } = await readResponseTextCapped(response, maxBytes);
    return {
      finalUrl: validatedUrl.toString(),
      status: response.status,
      contentType,
      bodyText: text,
      truncated,
    };
  }

  throw new UnsafeUrlError('Too many redirects');
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function parseAttributes(tagSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(tagSource)) !== null) {
    const key = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(value).trim();
  }
  return attrs;
}

function resolvePublicHttpUrl(candidate: string | undefined, baseUrl: string): string | undefined {
  if (!candidate) return undefined;
  try {
    const resolved = new URL(candidate, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return undefined;
    if (resolved.username || resolved.password) return undefined;
    return resolved.toString();
  } catch {
    return undefined;
  }
}

export function htmlToReadableMarkdown(html: string, baseUrl: string): string {
  if (!html.trim()) return '';

  // Remove non-content blocks first
  let source = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|header|script|style|noscript|svg|canvas|iframe|nav|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  const articleMatch = source.match(/<article\b[^>]*>([\s\S]*?)(?:<\/article>|$)/i);
  const mainMatch = !articleMatch ? source.match(/<main\b[^>]*>([\s\S]*?)(?:<\/main>|$)/i) : null;
  const bodyMatch = !articleMatch && !mainMatch ? source.match(/<body\b[^>]*>([\s\S]*?)(?:<\/body>|$)/i) : null;

  source = (articleMatch?.[1] ?? mainMatch?.[1] ?? bodyMatch?.[1] ?? source).replace(/<[^>]*$/, '');

  // Convert inline links with safe http(s) URLs
  source = source.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_full, attrPart: string, inner: string) => {
    const attrs = parseAttributes(attrPart);
    const label = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    const href = resolvePublicHttpUrl(attrs.href, baseUrl);
    if (!label) return '';
    return href ? `[${label}](${href})` : label;
  });

  // Convert headings, list items, blockquotes, paragraphs, and line breaks
  source = source
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '\n\n# $1\n\n')
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, '\n\n## $1\n\n')
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, '\n\n### $1\n\n')
    .replace(/<h[4-6]\b[^>]*>([\s\S]*?)<\/h[4-6]>/gi, '\n\n### $1\n\n')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, '\n\n> $1\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr|ul|ol|pre)>/gi, '\n\n')
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<[^>]+>/g, '');

  const lines = decodeHtmlEntities(source)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());

  const collapsed: string[] = [];
  for (const line of lines) {
    if (!line) {
      if (collapsed.length > 0 && collapsed[collapsed.length - 1] !== '') {
        collapsed.push('');
      }
      continue;
    }
    collapsed.push(line);
  }

  return collapsed.join('\n').trim().slice(0, 20_000);
}

export type UnfurlMetadata = {
  url: string;
  title: string;
  description: string;
  siteName: string;
  faviconUrl?: string;
  imageUrl?: string;
  readableMarkdown?: string;
};

export function extractUnfurlMetadata(
  html: string,
  finalUrl: string,
  options: { extractArticle?: boolean } = {},
): UnfurlMetadata {
  const parsedUrl = new URL(finalUrl);
  const metaMap = new Map<string, string>();

  const metaTagRegex = /<meta\b([^>]*?)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaTagRegex.exec(html)) !== null) {
    const attrs = parseAttributes(match[1]);
    const key = (attrs.property || attrs.name || '').toLowerCase();
    const content = attrs.content ?? '';
    if (key && content && !metaMap.has(key)) {
      metaMap.set(key, content);
    }
  }

  let rawTitleTag = '';
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    rawTitleTag = decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim();
  }

  let iconHref: string | undefined;
  const linkTagRegex = /<link\b([^>]*?)\/?>/gi;
  while ((match = linkTagRegex.exec(html)) !== null) {
    const attrs = parseAttributes(match[1]);
    const rel = (attrs.rel || '').toLowerCase();
    if ((rel.includes('icon') || rel === 'apple-touch-icon') && attrs.href) {
      iconHref = attrs.href;
      break;
    }
  }

  const title = (
    metaMap.get('og:title') ||
    metaMap.get('twitter:title') ||
    rawTitleTag ||
    parsedUrl.hostname
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);

  const description = (
    metaMap.get('og:description') ||
    metaMap.get('twitter:description') ||
    metaMap.get('description') ||
    ''
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);

  const siteName = (
    metaMap.get('og:site_name') ||
    metaMap.get('application-name') ||
    parsedUrl.hostname
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  const faviconUrl =
    resolvePublicHttpUrl(iconHref, finalUrl) ||
    resolvePublicHttpUrl('/favicon.ico', finalUrl);

  const imageUrl = resolvePublicHttpUrl(
    metaMap.get('og:image') || metaMap.get('og:image:url') || metaMap.get('twitter:image'),
    finalUrl,
  );

  const result: UnfurlMetadata = {
    url: finalUrl,
    title,
    description,
    siteName,
    ...(faviconUrl ? { faviconUrl } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };

  if (options.extractArticle) {
    result.readableMarkdown = htmlToReadableMarkdown(html, finalUrl);
  }

  return result;
}
