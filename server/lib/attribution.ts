import { randomUUID, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import { withSystemRlsContext } from '../db/rls';
import { attributionVisits, userAttributions } from '../db/schema';

export type AttributionMilestone =
  | 'first_board'
  | 'first_ai'
  | 'first_collab'
  | 'first_api_token';

export type AttributionTouchInput = {
  visitorId?: unknown;
  ref?: unknown;
  lastRef?: unknown;
  utmSource?: unknown;
  utmMedium?: unknown;
  utmCampaign?: unknown;
  landingPath?: unknown;
  referrer?: unknown;
  firstTouchAt?: unknown;
};

export type ChannelFunnelRow = {
  ref: string;
  visits: number;
  uniqueVisitors: number;
  signups: number;
  signupConversionRate: number;
  firstBoard: number;
  firstAi: number;
  activated24h: number;
  firstCollab: number;
  firstApiToken: number;
};

export type AttributionSummaryReport = {
  windowDays: number;
  generatedAt: string;
  totals: Omit<ChannelFunnelRow, 'ref'>;
  channels: ChannelFunnelRow[];
};

const REF_SLUG_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
const VISITOR_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

const SELF_REFERER_SUFFIXES = [
  'cattenbox.com',
  'cattenbox.app',
  'clerk.accounts.dev',
  'clerk.com',
  'localhost',
  '127.0.0.1',
];

export function normalizeChannelSlug(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleaned || !REF_SLUG_RE.test(cleaned)) return '';
  // Normalize common aliases so campaign dashboards stay tidy.
  if (cleaned === 'hackernews' || cleaned === 'hacker-news' || cleaned === 'ycombinator') return 'hn';
  if (cleaned === 'twitter') return 'x';
  if (cleaned === 'xhs' || cleaned === 'rednote') return 'xiaohongshu';
  if (cleaned === 'ph' || cleaned === 'product-hunt') return 'producthunt';
  return cleaned;
}

export function normalizeOptionalTag(raw: unknown, maxLen = 80): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/[\r\n\t<>]/g, '').slice(0, maxLen);
  return trimmed || null;
}

export function normalizeLandingPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return '/';
  // Strip query/hash and control chars, cap length.
  const pathOnly = trimmed.split(/[?#]/)[0]?.replace(/[\r\n\t<>"]/g, '').slice(0, 160) || '/';
  return pathOnly;
}

export function normalizeVisitorId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return VISITOR_ID_RE.test(trimmed) ? trimmed : null;
}

export function extractExternalReferrerHost(raw: unknown, ownHost?: string): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const candidate = raw.trim();
  let host = '';
  try {
    host = candidate.includes('://')
      ? new URL(candidate).hostname.toLowerCase()
      : candidate.split('/')[0]!.split(':')[0]!.toLowerCase();
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '').trim();
  if (!host || !/^[a-z0-9.-]+$/.test(host)) return null;
  const normalizedOwn = ownHost?.toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '');
  if (normalizedOwn && (host === normalizedOwn || host.endsWith(`.${normalizedOwn}`))) {
    return null;
  }
  if (
    SELF_REFERER_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    )
  ) {
    return null;
  }
  return host.slice(0, 120);
}

export function inferChannelFromReferrerHost(host: string | null): string {
  if (!host) return '';
  if (host === 'news.ycombinator.com' || host.endsWith('.ycombinator.com')) return 'hn';
  if (host === 'v2ex.com' || host.endsWith('.v2ex.com')) return 'v2ex';
  if (host === 'okjike.com' || host.endsWith('.okjike.com')) return 'jike';
  if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com') {
    return 'xiaohongshu';
  }
  if (host === 'x.com' || host === 'twitter.com' || host === 't.co') return 'x';
  if (host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it') return 'reddit';
  if (host === 'sspai.com' || host.endsWith('.sspai.com')) return 'sspai';
  if (host === 'producthunt.com' || host.endsWith('.producthunt.com')) return 'producthunt';
  if (host === 'github.com' || host.endsWith('.github.com')) return 'github';
  if (
    host.startsWith('google.') ||
    host.includes('.google.') ||
    host === 'bing.com' ||
    host.endsWith('.bing.com') ||
    host === 'duckduckgo.com' ||
    host === 'baidu.com' ||
    host.endsWith('.baidu.com')
  ) {
    return 'search';
  }
  return normalizeChannelSlug(host) || 'referral';
}

export function resolveNormalizedTouch(
  input: AttributionTouchInput,
  ownHost?: string,
): {
  visitorId: string | null;
  ref: string;
  lastRef: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  landingPath: string;
  referrerHost: string | null;
  firstTouchAt: Date | null;
} {
  const explicitRef = normalizeChannelSlug(input.ref);
  const utmSourceSlug = normalizeChannelSlug(input.utmSource);
  const referrerHost = extractExternalReferrerHost(input.referrer, ownHost);
  const inferredFromReferrer = inferChannelFromReferrerHost(referrerHost);

  const ref = explicitRef || utmSourceSlug || inferredFromReferrer || 'direct';
  const explicitLast = normalizeChannelSlug(input.lastRef);

  let firstTouchAt: Date | null = null;
  if (typeof input.firstTouchAt === 'string' || typeof input.firstTouchAt === 'number') {
    const parsed = new Date(input.firstTouchAt);
    if (!Number.isNaN(parsed.getTime())) {
      firstTouchAt = parsed;
    }
  }

  return {
    visitorId: normalizeVisitorId(input.visitorId),
    ref,
    lastRef: explicitLast || ref,
    utmSource: normalizeOptionalTag(input.utmSource, 64),
    utmMedium: normalizeOptionalTag(input.utmMedium, 64),
    utmCampaign: normalizeOptionalTag(input.utmCampaign, 96),
    landingPath: normalizeLandingPath(input.landingPath),
    referrerHost,
    firstTouchAt,
  };
}

export function isAttributionStatsAdminAuthorized(params: {
  authorizationHeader?: string;
  actorUserId?: string | null;
  env?: Record<string, string | undefined>;
}): boolean {
  const env = params.env ?? process.env;
  const configuredToken = env.ADMIN_STATS_TOKEN?.trim() ?? '';
  const authHeader = params.authorizationHeader?.trim() ?? '';

  if (configuredToken && authHeader.toLowerCase().startsWith('bearer ')) {
    const provided = authHeader.slice(7).trim();
    const expectedBuf = Buffer.from(configuredToken, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (
      expectedBuf.length === providedBuf.length &&
      timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return true;
    }
  }

  const adminUsersRaw = env.ADMIN_USER_IDS?.trim() ?? '';
  if (adminUsersRaw && params.actorUserId) {
    const allowed = new Set(
      adminUsersRaw
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );
    if (allowed.has(params.actorUserId)) {
      return true;
    }
  }

  return false;
}

export interface AttributionService {
  recordVisit(input: AttributionTouchInput, ownHost?: string): Promise<{ ref: string }>;
  identifyUser(
    userId: string,
    input: AttributionTouchInput,
    ownHost?: string,
  ): Promise<{ ref: string }>;
  recordMilestone(userId: string, milestone: AttributionMilestone, now?: Date): Promise<void>;
  getSummary(windowDays?: number): Promise<AttributionSummaryReport>;
}

export function createAttributionService(): AttributionService {
  return {
    async recordVisit(input, ownHost) {
      const normalized = resolveNormalizedTouch(input, ownHost);
      const visitorId = normalized.visitorId ?? `anon_${randomUUID().replace(/-/g, '')}`;
      await withSystemRlsContext(async (tx) => {
        await tx.insert(attributionVisits).values({
          visitId: `vis_${randomUUID()}`,
          visitorId,
          ref: normalized.ref,
          utmSource: normalized.utmSource,
          utmMedium: normalized.utmMedium,
          utmCampaign: normalized.utmCampaign,
          landingPath: normalized.landingPath,
          referrerHost: normalized.referrerHost,
        });
      });
      return { ref: normalized.ref };
    },

    async identifyUser(userId, input, ownHost) {
      const normalized = resolveNormalizedTouch(input, ownHost);
      const now = new Date();
      let effectiveRef = normalized.ref;

      await withSystemRlsContext(async (tx) => {
        const rows = await tx.execute<{ ref: string }>(sql`
          INSERT INTO user_attributions (
            user_id,
            visitor_id,
            ref,
            last_ref,
            utm_source,
            utm_medium,
            utm_campaign,
            landing_path,
            referrer_host,
            first_touch_at,
            signed_up_at,
            updated_at
          )
          VALUES (
            ${userId},
            ${normalized.visitorId},
            ${normalized.ref},
            ${normalized.lastRef},
            ${normalized.utmSource},
            ${normalized.utmMedium},
            ${normalized.utmCampaign},
            ${normalized.landingPath},
            ${normalized.referrerHost},
            ${normalized.firstTouchAt},
            ${now},
            ${now}
          )
          ON CONFLICT (user_id) DO UPDATE SET
            visitor_id = COALESCE(user_attributions.visitor_id, EXCLUDED.visitor_id),
            ref = CASE
              WHEN user_attributions.ref = 'direct' AND EXCLUDED.ref <> 'direct' THEN EXCLUDED.ref
              ELSE user_attributions.ref
            END,
            last_ref = CASE
              WHEN EXCLUDED.last_ref IS NOT NULL AND EXCLUDED.last_ref <> 'direct' THEN EXCLUDED.last_ref
              ELSE COALESCE(user_attributions.last_ref, EXCLUDED.last_ref)
            END,
            utm_source = COALESCE(user_attributions.utm_source, EXCLUDED.utm_source),
            utm_medium = COALESCE(user_attributions.utm_medium, EXCLUDED.utm_medium),
            utm_campaign = COALESCE(user_attributions.utm_campaign, EXCLUDED.utm_campaign),
            landing_path = CASE
              WHEN user_attributions.landing_path = '/' AND EXCLUDED.landing_path <> '/' THEN EXCLUDED.landing_path
              ELSE user_attributions.landing_path
            END,
            referrer_host = COALESCE(user_attributions.referrer_host, EXCLUDED.referrer_host),
            first_touch_at = COALESCE(user_attributions.first_touch_at, EXCLUDED.first_touch_at),
            updated_at = ${now}
          RETURNING ref
        `);
        if (rows.rows[0]?.ref) {
          effectiveRef = rows.rows[0].ref;
        }
      });

      return { ref: effectiveRef };
    },

    async recordMilestone(userId, milestone, now = new Date()) {
      const trimmed = userId.trim();
      if (!trimmed || trimmed.startsWith('org_')) return;

      await withSystemRlsContext(async (tx) => {
        if (milestone === 'first_board') {
          await tx
            .insert(userAttributions)
            .values({ userId: trimmed, ref: 'direct', signedUpAt: now, firstBoardAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: userAttributions.userId,
              set: {
                firstBoardAt: sql`COALESCE(${userAttributions.firstBoardAt}, ${now})`,
                updatedAt: now,
              },
            });
        } else if (milestone === 'first_ai') {
          await tx
            .insert(userAttributions)
            .values({ userId: trimmed, ref: 'direct', signedUpAt: now, firstAiAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: userAttributions.userId,
              set: {
                firstAiAt: sql`COALESCE(${userAttributions.firstAiAt}, ${now})`,
                updatedAt: now,
              },
            });
        } else if (milestone === 'first_collab') {
          await tx
            .insert(userAttributions)
            .values({ userId: trimmed, ref: 'direct', signedUpAt: now, firstCollabAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: userAttributions.userId,
              set: {
                firstCollabAt: sql`COALESCE(${userAttributions.firstCollabAt}, ${now})`,
                updatedAt: now,
              },
            });
        } else if (milestone === 'first_api_token') {
          await tx
            .insert(userAttributions)
            .values({ userId: trimmed, ref: 'direct', signedUpAt: now, firstApiTokenAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: userAttributions.userId,
              set: {
                firstApiTokenAt: sql`COALESCE(${userAttributions.firstApiTokenAt}, ${now})`,
                updatedAt: now,
              },
            });
        }
      });
    },

    async getSummary(rawWindowDays = 30): Promise<AttributionSummaryReport> {
      const windowDays = Math.min(365, Math.max(1, Math.floor(rawWindowDays)));
      const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

      const { visitRows, userRows } = await withSystemRlsContext(async (tx) => {
        const vRes = await tx.execute<{
          ref: string;
          visits: string | number;
          unique_visitors: string | number;
        }>(sql`
          SELECT
            ref,
            COUNT(*)::int AS visits,
            COUNT(DISTINCT visitor_id)::int AS unique_visitors
          FROM attribution_visits
          WHERE created_at >= ${cutoff}
          GROUP BY ref
        `);

        const uRes = await tx.execute<{
          ref: string;
          signups: string | number;
          first_board: string | number;
          first_ai: string | number;
          activated_24h: string | number;
          first_collab: string | number;
          first_api_token: string | number;
        }>(sql`
          WITH enriched_users AS (
            SELECT
              ua.user_id,
              ua.ref,
              ua.signed_up_at,
              COALESCE(
                ua.first_board_at,
                (SELECT MIN(b.created_at) FROM boards b WHERE b.user_id = ua.user_id)
              ) AS board_at,
              COALESCE(
                ua.first_ai_at,
                (SELECT MIN(j.created_at) FROM ai_jobs j WHERE j.user_id = ua.user_id OR j.owner_id = ua.user_id),
                (SELECT ub.updated_at FROM user_billing ub WHERE ub.user_id = ua.user_id AND ub.ai_count > 0)
              ) AS ai_at,
              COALESCE(
                ua.first_collab_at,
                (SELECT MIN(bm.created_at) FROM board_members bm WHERE bm.invited_by = ua.user_id AND (bm.member_user_id IS NULL OR bm.member_user_id <> ua.user_id)),
                (SELECT MIN(bsl.created_at) FROM board_share_links bsl WHERE bsl.created_by = ua.user_id)
              ) AS collab_at,
              COALESCE(
                ua.first_api_token_at,
                (SELECT MIN(at.created_at) FROM api_tokens at WHERE at.actor_user_id = ua.user_id OR at.user_id = ua.user_id)
              ) AS token_at
            FROM user_attributions ua
            WHERE ua.signed_up_at >= ${cutoff}
          )
          SELECT
            ref,
            COUNT(*)::int AS signups,
            COUNT(*) FILTER (WHERE board_at IS NOT NULL)::int AS first_board,
            COUNT(*) FILTER (WHERE ai_at IS NOT NULL)::int AS first_ai,
            COUNT(*) FILTER (
              WHERE board_at IS NOT NULL
                AND ai_at IS NOT NULL
                AND GREATEST(board_at, ai_at) <= signed_up_at + interval '24 hours'
            )::int AS activated_24h,
            COUNT(*) FILTER (WHERE collab_at IS NOT NULL)::int AS first_collab,
            COUNT(*) FILTER (WHERE token_at IS NOT NULL)::int AS first_api_token
          FROM enriched_users
          GROUP BY ref
        `);

        return { visitRows: vRes.rows, userRows: uRes.rows };
      });

      const byRef = new Map<string, ChannelFunnelRow>();
      const ensureRow = (ref: string): ChannelFunnelRow => {
        const existing = byRef.get(ref);
        if (existing) return existing;
        const fresh: ChannelFunnelRow = {
          ref,
          visits: 0,
          uniqueVisitors: 0,
          signups: 0,
          signupConversionRate: 0,
          firstBoard: 0,
          firstAi: 0,
          activated24h: 0,
          firstCollab: 0,
          firstApiToken: 0,
        };
        byRef.set(ref, fresh);
        return fresh;
      };

      for (const v of visitRows) {
        const row = ensureRow(v.ref);
        row.visits = Number(v.visits) || 0;
        row.uniqueVisitors = Number(v.unique_visitors) || 0;
      }

      for (const u of userRows) {
        const row = ensureRow(u.ref);
        row.signups = Number(u.signups) || 0;
        row.firstBoard = Number(u.first_board) || 0;
        row.firstAi = Number(u.first_ai) || 0;
        row.activated24h = Number(u.activated_24h) || 0;
        row.firstCollab = Number(u.first_collab) || 0;
        row.firstApiToken = Number(u.first_api_token) || 0;
      }

      const channels = Array.from(byRef.values())
        .map((row) => ({
          ...row,
          signupConversionRate:
            row.uniqueVisitors > 0
              ? Number(((row.signups / row.uniqueVisitors) * 100).toFixed(1))
              : 0,
        }))
        .sort((a, b) => b.signups - a.signups || b.uniqueVisitors - a.uniqueVisitors || a.ref.localeCompare(b.ref));

      const totals = channels.reduce(
        (acc, row) => {
          acc.visits += row.visits;
          acc.uniqueVisitors += row.uniqueVisitors;
          acc.signups += row.signups;
          acc.firstBoard += row.firstBoard;
          acc.firstAi += row.firstAi;
          acc.activated24h += row.activated24h;
          acc.firstCollab += row.firstCollab;
          acc.firstApiToken += row.firstApiToken;
          return acc;
        },
        {
          visits: 0,
          uniqueVisitors: 0,
          signups: 0,
          signupConversionRate: 0,
          firstBoard: 0,
          firstAi: 0,
          activated24h: 0,
          firstCollab: 0,
          firstApiToken: 0,
        },
      );
      totals.signupConversionRate =
        totals.uniqueVisitors > 0
          ? Number(((totals.signups / totals.uniqueVisitors) * 100).toFixed(1))
          : 0;

      return {
        windowDays,
        generatedAt: new Date().toISOString(),
        totals,
        channels,
      };
    },
  };
}

export const defaultAttributionService = createAttributionService();

/**
 * Best-effort fire-and-forget milestone hook for product routes.
 * Never throws or blocks user requests, and skips cleanly in unit-test environments without a live database.
 */
export function trackAttributionMilestoneSafely(
  userId: string | null | undefined,
  milestone: AttributionMilestone,
  service: AttributionService = defaultAttributionService,
): void {
  if (!userId || !userId.trim() || userId.startsWith('org_')) return;
  if (process.env.NODE_ENV === 'test' && !process.env.TEST_ATTRIBUTION_LIVE_DB) return;
  void db; // touch client lazy binding
  void service.recordMilestone(userId, milestone).catch(() => {
    // Non-blocking telemetry: ignore transient DB / missing-migration errors.
  });
}
