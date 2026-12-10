export type StoredAttribution = {
  visitorId: string;
  ref: string;
  lastRef: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  landingPath: string;
  referrer: string | null;
  firstTouchAt: string;
  syncedUserId?: string;
  syncedRef?: string;
};

export const ATTRIBUTION_STORAGE_KEY = 'cattenbox:attribution:v1';
const VISIT_SESSION_PREFIX = 'cattenbox:attribution-visit:v1:';

const REF_SLUG_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;

export function normalizeClientChannelSlug(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleaned || !REF_SLUG_RE.test(cleaned)) return '';
  if (cleaned === 'hackernews' || cleaned === 'hacker-news' || cleaned === 'ycombinator') return 'hn';
  if (cleaned === 'twitter') return 'x';
  if (cleaned === 'xhs' || cleaned === 'rednote') return 'xiaohongshu';
  if (cleaned === 'ph' || cleaned === 'product-hunt') return 'producthunt';
  return cleaned;
}

function generateVisitorId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `v_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `v_${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`;
}

function sanitizeExternalReferrer(referrer: string, currentHost: string): string | null {
  const trimmed = referrer.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const refHost = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const ownHost = currentHost.toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '');
    if (!refHost || refHost === ownHost || refHost.endsWith(`.${ownHost}`)) return null;
    if (
      refHost.endsWith('clerk.accounts.dev') ||
      refHost.endsWith('clerk.com') ||
      refHost === 'localhost' ||
      refHost === '127.0.0.1'
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export type MinimalStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function readStoredAttribution(storage?: MinimalStorage | null): StoredAttribution | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAttribution>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.visitorId !== 'string') return null;
    return {
      visitorId: parsed.visitorId,
      ref: typeof parsed.ref === 'string' && parsed.ref ? parsed.ref : 'direct',
      lastRef: typeof parsed.lastRef === 'string' && parsed.lastRef ? parsed.lastRef : parsed.ref || 'direct',
      utmSource: typeof parsed.utmSource === 'string' ? parsed.utmSource : null,
      utmMedium: typeof parsed.utmMedium === 'string' ? parsed.utmMedium : null,
      utmCampaign: typeof parsed.utmCampaign === 'string' ? parsed.utmCampaign : null,
      landingPath: typeof parsed.landingPath === 'string' && parsed.landingPath.startsWith('/') ? parsed.landingPath : '/',
      referrer: typeof parsed.referrer === 'string' ? parsed.referrer : null,
      firstTouchAt: typeof parsed.firstTouchAt === 'string' ? parsed.firstTouchAt : new Date().toISOString(),
      syncedUserId: typeof parsed.syncedUserId === 'string' ? parsed.syncedUserId : undefined,
      syncedRef: typeof parsed.syncedRef === 'string' ? parsed.syncedRef : undefined,
    };
  } catch {
    return null;
  }
}

export function captureAttributionFromLocation(params: {
  search: string;
  pathname: string;
  host: string;
  referrer: string;
  storage?: MinimalStorage | null;
  nowIso?: string;
}): { stored: StoredAttribution; hasExplicitCampaign: boolean } {
  const { search, pathname, host, referrer, storage } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const query = new URLSearchParams(search);

  const explicitRef = normalizeClientChannelSlug(query.get('ref') ?? query.get('source'));
  const utmSourceRaw = query.get('utm_source')?.trim().slice(0, 64) || null;
  const utmMediumRaw = query.get('utm_medium')?.trim().slice(0, 64) || null;
  const utmCampaignRaw = query.get('utm_campaign')?.trim().slice(0, 96) || null;
  const utmSourceSlug = normalizeClientChannelSlug(utmSourceRaw);
  const externalReferrer = sanitizeExternalReferrer(referrer, host);

  const incomingChannel = explicitRef || utmSourceSlug;
  const hasExplicitCampaign = Boolean(incomingChannel);

  const existing = readStoredAttribution(storage);
  const next: StoredAttribution = existing
    ? {
        ...existing,
        ref:
          existing.ref === 'direct' && incomingChannel
            ? incomingChannel
            : existing.ref,
        lastRef: incomingChannel || existing.lastRef || existing.ref,
        utmSource: existing.utmSource ?? utmSourceRaw,
        utmMedium: existing.utmMedium ?? utmMediumRaw,
        utmCampaign: existing.utmCampaign ?? utmCampaignRaw,
        referrer: existing.referrer ?? externalReferrer,
      }
    : {
        visitorId: generateVisitorId(),
        ref: incomingChannel || 'direct',
        lastRef: incomingChannel || 'direct',
        utmSource: utmSourceRaw,
        utmMedium: utmMediumRaw,
        utmCampaign: utmCampaignRaw,
        landingPath: pathname.startsWith('/') ? pathname : '/',
        referrer: externalReferrer,
        firstTouchAt: nowIso,
      };

  if (storage) {
    try {
      storage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota / private mode failures.
    }
  }

  return { stored: next, hasExplicitCampaign };
}

export async function reportBrowserVisitOnce(apiEndpoint: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const { stored, hasExplicitCampaign } = captureAttributionFromLocation({
    search: window.location.search,
    pathname: window.location.pathname,
    host: window.location.host,
    referrer: document.referrer || '',
    storage: window.localStorage,
  });

  // Record visits on landing/public pages or whenever an explicit ?ref= / ?utm_source= arrives.
  const isPublicEntry =
    window.location.pathname === '/' ||
    window.location.pathname.startsWith('/public/') ||
    window.location.pathname.startsWith('/sign-up');
  if (!isPublicEntry && !hasExplicitCampaign) return;

  const sessionKey = `${VISIT_SESSION_PREFIX}${stored.lastRef || stored.ref}`;
  try {
    if (window.sessionStorage.getItem(sessionKey)) return;
    window.sessionStorage.setItem(sessionKey, '1');
  } catch {
    // Proceed once even if sessionStorage is restricted.
  }

  const base = apiEndpoint.replace(/\/+$/, '');
  try {
    await fetch(`${base}/attribution/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        visitorId: stored.visitorId,
        ref: hasExplicitCampaign ? stored.lastRef : stored.ref,
        utmSource: stored.utmSource,
        utmMedium: stored.utmMedium,
        utmCampaign: stored.utmCampaign,
        landingPath: stored.landingPath,
        referrer: stored.referrer,
        firstTouchAt: stored.firstTouchAt,
      }),
      keepalive: true,
    });
  } catch {
    // Attribution telemetry must never disrupt the user experience.
  }
}

export async function identifyAttributedUserOnce(params: {
  apiEndpoint: string;
  userId: string;
  getToken: () => Promise<string | null>;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  const { apiEndpoint, userId, getToken } = params;
  if (!userId || userId.startsWith('org_')) return;

  const stored =
    readStoredAttribution(window.localStorage) ??
    captureAttributionFromLocation({
      search: window.location.search,
      pathname: window.location.pathname,
      host: window.location.host,
      referrer: document.referrer || '',
      storage: window.localStorage,
    }).stored;

  if (stored.syncedUserId === userId && stored.syncedRef === stored.ref) {
    return;
  }

  try {
    const token = await getToken();
    if (!token) return;
    const base = apiEndpoint.replace(/\/+$/, '');
    const res = await fetch(`${base}/attribution/identify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        visitorId: stored.visitorId,
        ref: stored.ref,
        lastRef: stored.lastRef,
        utmSource: stored.utmSource,
        utmMedium: stored.utmMedium,
        utmCampaign: stored.utmCampaign,
        landingPath: stored.landingPath,
        referrer: stored.referrer,
        firstTouchAt: stored.firstTouchAt,
      }),
    });
    if (res.ok) {
      const updated: StoredAttribution = {
        ...stored,
        syncedUserId: userId,
        syncedRef: stored.ref,
      };
      window.localStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(updated));
    }
  } catch {
    // Non-blocking: will retry cleanly on next authenticated page load.
  }
}
