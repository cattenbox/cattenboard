import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  extractExternalReferrerHost,
  inferChannelFromReferrerHost,
  isAttributionStatsAdminAuthorized,
  normalizeChannelSlug,
  resolveNormalizedTouch,
  type AttributionService,
  type AttributionSummaryReport,
} from '../server/lib/attribution';
import { createAttributionRoutes } from '../server/routes/attribution';
import {
  captureAttributionFromLocation,
  readStoredAttribution,
} from '../src/lib/attribution';
import { messages } from '../src/i18n';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('channel attribution normalization & referrer inference', () => {
  test('normalizes explicit ref slugs and common aliases', () => {
    expect(normalizeChannelSlug('V2EX')).toBe('v2ex');
    expect(normalizeChannelSlug('HackerNews')).toBe('hn');
    expect(normalizeChannelSlug('twitter')).toBe('x');
    expect(normalizeChannelSlug('xhs')).toBe('xiaohongshu');
    expect(normalizeChannelSlug('ph')).toBe('producthunt');
    expect(normalizeChannelSlug('  r_PKMS  ')).toBe('r_pkms');
    expect(normalizeChannelSlug('<script>alert(1)</script>')).toBe('script-alert-1-script');
    expect(normalizeChannelSlug('   ')).toBe('');
  });

  test('extracts external referrer hosts and ignores self/Clerk domains', () => {
    expect(extractExternalReferrerHost('https://www.v2ex.com/t/123456', 'cattenbox.com')).toBe('v2ex.com');
    expect(extractExternalReferrerHost('https://news.ycombinator.com/item?id=1', 'cattenbox.com')).toBe(
      'news.ycombinator.com',
    );
    expect(extractExternalReferrerHost('https://cattenbox.com/sign-up', 'cattenbox.com')).toBeNull();
    expect(extractExternalReferrerHost('https://accounts.clerk.com/sign-in', 'cattenbox.com')).toBeNull();
    expect(extractExternalReferrerHost('http://localhost:5173/', 'localhost:5173')).toBeNull();
  });

  test('maps external referrers to canonical channels when ref/utm_source are absent', () => {
    expect(inferChannelFromReferrerHost('news.ycombinator.com')).toBe('hn');
    expect(inferChannelFromReferrerHost('v2ex.com')).toBe('v2ex');
    expect(inferChannelFromReferrerHost('web.okjike.com')).toBe('jike');
    expect(inferChannelFromReferrerHost('xiaohongshu.com')).toBe('xiaohongshu');
    expect(inferChannelFromReferrerHost('t.co')).toBe('x');
    expect(inferChannelFromReferrerHost('old.reddit.com')).toBe('reddit');
    expect(inferChannelFromReferrerHost('sspai.com')).toBe('sspai');
    expect(inferChannelFromReferrerHost('producthunt.com')).toBe('producthunt');
    expect(inferChannelFromReferrerHost('github.com')).toBe('github');
    expect(inferChannelFromReferrerHost('google.com')).toBe('search');

    const resolved = resolveNormalizedTouch(
      {
        visitorId: 'v_1234567890abcdef',
        landingPath: '/?ref=v2ex#hero',
        referrer: 'https://news.ycombinator.com/item?id=99',
      },
      'cattenbox.com',
    );
    expect(resolved.ref).toBe('hn');
    expect(resolved.landingPath).toBe('/');
  });
});

describe('client-side attribution capture (first-touch + last-touch)', () => {
  test('persists ?ref= across OAuth redirects and preserves first-touch ref while updating lastRef', () => {
    const storage = createMemoryStorage();

    // 1. User lands via V2EX link
    const first = captureAttributionFromLocation({
      search: '?ref=v2ex',
      pathname: '/',
      host: 'cattenbox.com',
      referrer: 'https://www.v2ex.com/t/100',
      storage,
      nowIso: '2026-12-10T04:00:00.000Z',
    });
    expect(first.hasExplicitCampaign).toBe(true);
    expect(first.stored.ref).toBe('v2ex');
    expect(first.stored.lastRef).toBe('v2ex');

    // 2. User navigates to /sign-up (no query string)
    const second = captureAttributionFromLocation({
      search: '',
      pathname: '/sign-up',
      host: 'cattenbox.com',
      referrer: 'https://cattenbox.com/',
      storage,
    });
    expect(second.stored.ref).toBe('v2ex');
    expect(second.stored.visitorId).toBe(first.stored.visitorId);

    // 3. User later clicks an HN link before signing up: first-touch stays v2ex, lastRef becomes hn
    const third = captureAttributionFromLocation({
      search: '?ref=hn',
      pathname: '/',
      host: 'cattenbox.com',
      referrer: 'https://news.ycombinator.com/',
      storage,
    });
    expect(third.stored.ref).toBe('v2ex');
    expect(third.stored.lastRef).toBe('hn');
    expect(readStoredAttribution(storage)?.ref).toBe('v2ex');
  });

  test('upgrades initial direct visit to explicit campaign ref if clicked before signup', () => {
    const storage = createMemoryStorage();
    captureAttributionFromLocation({
      search: '',
      pathname: '/',
      host: 'cattenbox.com',
      referrer: '',
      storage,
    });
    expect(readStoredAttribution(storage)?.ref).toBe('direct');

    captureAttributionFromLocation({
      search: '?utm_source=jike&utm_medium=social',
      pathname: '/',
      host: 'cattenbox.com',
      referrer: '',
      storage,
    });
    const upgraded = readStoredAttribution(storage);
    expect(upgraded?.ref).toBe('jike');
    expect(upgraded?.utmSource).toBe('jike');
    expect(upgraded?.utmMedium).toBe('social');
  });
});

describe('attribution HTTP routes & admin summary guard', () => {
  const calls: Array<{ kind: string; userId?: string; ref?: string }> = [];
  const fakeSummary: AttributionSummaryReport = {
    windowDays: 14,
    generatedAt: '2026-12-10T04:00:00.000Z',
    totals: {
      visits: 120,
      uniqueVisitors: 100,
      signups: 25,
      signupConversionRate: 25,
      firstBoard: 20,
      firstAi: 18,
      activated24h: 16,
      firstCollab: 5,
      firstApiToken: 7,
    },
    channels: [
      {
        ref: 'v2ex',
        visits: 80,
        uniqueVisitors: 70,
        signups: 18,
        signupConversionRate: 25.7,
        firstBoard: 15,
        firstAi: 14,
        activated24h: 13,
        firstCollab: 4,
        firstApiToken: 5,
      },
    ],
  };

  const fakeService: AttributionService = {
    async recordVisit(input, ownHost) {
      const normalized = resolveNormalizedTouch(input, ownHost);
      calls.push({ kind: 'visit', ref: normalized.ref });
      return { ref: normalized.ref };
    },
    async identifyUser(userId, input, ownHost) {
      const normalized = resolveNormalizedTouch(input, ownHost);
      calls.push({ kind: 'identify', userId, ref: normalized.ref });
      return { ref: normalized.ref };
    },
    async recordMilestone() {},
    async getSummary(days = 30) {
      return { ...fakeSummary, windowDays: days };
    },
  };

  const routes = createAttributionRoutes({
    service: fakeService,
    env: {
      ADMIN_STATS_TOKEN: 'secret_stats_token_123',
      ADMIN_USER_IDS: 'user_founder_1,user_ops_2',
    },
    authenticate: async (header) => {
      if (header === 'Bearer clerk_user_founder') {
        return {
          ok: true,
          scope: {
            authType: 'clerk',
            actorUserId: 'user_founder_1',
            dataOwnerId: 'user_founder_1',
            workspaceId: 'default',
            claims: {},
          },
        };
      }
      if (header === 'Bearer clerk_regular_user') {
        return {
          ok: true,
          scope: {
            authType: 'clerk',
            actorUserId: 'user_regular_9',
            dataOwnerId: 'user_regular_9',
            workspaceId: 'default',
            claims: {},
          },
        };
      }
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  test('POST /attribution/visit records anonymous channel touch', async () => {
    const res = await routes.request('https://cattenbox.com/attribution/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorId: 'v_abcdef123456', ref: 'v2ex', landingPath: '/' }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ref: 'v2ex' });
  });

  test('POST /attribution/identify requires auth and attributes Clerk user', async () => {
    const unauth = await routes.request('https://cattenbox.com/attribution/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'hn' }),
    });
    expect(unauth.status).toBe(401);

    const authed = await routes.request('https://cattenbox.com/attribution/identify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer clerk_regular_user',
      },
      body: JSON.stringify({ visitorId: 'v_abcdef123456', ref: 'hn' }),
    });
    expect(authed.status).toBe(200);
    expect(await authed.json()).toEqual({ ok: true, ref: 'hn' });
    expect(calls.some((c) => c.kind === 'identify' && c.userId === 'user_regular_9' && c.ref === 'hn')).toBe(true);
  });

  test('GET /attribution/summary enforces ADMIN_STATS_TOKEN or ADMIN_USER_IDS', async () => {
    expect(
      isAttributionStatsAdminAuthorized({
        authorizationHeader: 'Bearer wrong_token',
        env: { ADMIN_STATS_TOKEN: 'secret_stats_token_123' },
      }),
    ).toBe(false);

    const denied = await routes.request('https://cattenbox.com/attribution/summary', {
      headers: { Authorization: 'Bearer clerk_regular_user' },
    });
    expect(denied.status).toBe(401);

    const byToken = await routes.request('https://cattenbox.com/attribution/summary?days=14', {
      headers: { Authorization: 'Bearer secret_stats_token_123' },
    });
    expect(byToken.status).toBe(200);
    const body1 = (await byToken.json()) as AttributionSummaryReport;
    expect(body1.windowDays).toBe(14);
    expect(body1.channels[0]?.ref).toBe('v2ex');

    const byAdminClerk = await routes.request('https://cattenbox.com/attribution/summary?days=7', {
      headers: { Authorization: 'Bearer clerk_user_founder' },
    });
    expect(byAdminClerk.status).toBe(200);
    const body2 = (await byAdminClerk.json()) as AttributionSummaryReport;
    expect(body2.windowDays).toBe(7);
  });
});

describe('migration 0019 & landing page copy contract', () => {
  test('0019_channel_attribution.sql enables non-FORCE RLS on attribution tables', () => {
    const sqlText = readFileSync(
      resolve(import.meta.dir, '../drizzle/0019_channel_attribution.sql'),
      'utf8',
    );
    expect(sqlText).toContain('ALTER TABLE "attribution_visits" ENABLE ROW LEVEL SECURITY;');
    expect(sqlText).toContain('ALTER TABLE "user_attributions" ENABLE ROW LEVEL SECURITY;');
    expect(sqlText).not.toMatch(/FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
  });

  test('landing page copyright year is 2026 in both English and Chinese and free tier stays 10 generations', () => {
    expect(messages.en.landingFooterCopyright).toBe('© 2026 Cattenbox');
    expect(messages.zh.landingFooterCopyright).toBe('© 2026 Cattenbox');
    expect(messages.en.landingBillingSubtitle).toContain('10 free AI generations');
    expect(messages.zh.landingBillingSubtitle).toContain('10 次 AI 生成');
  });
});
