import type { BoardRole } from '../../shared/collaboration';
import { logger } from '../logger';
import { readTrustedProxyHops } from '../rateLimit';

export const RESEND_API_ENDPOINT = 'https://api.resend.com/emails';
export const DEFAULT_RESEND_FROM_EMAIL = 'Cattenbox Whiteboard <noreply@cattenbox.com>';
export const DEFAULT_PUBLIC_APP_URL = 'https://whiteboard.cattenbox.com';
export const RESEND_REQUEST_TIMEOUT_MS = 8_000;
export const MAX_COMMENT_SNIPPET_LENGTH = 300;
export const MAX_COMMENT_EMAIL_RECIPIENTS = 5;

const SIMPLE_EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const HAS_CONTROL_CHAR_PATTERN = /[\r\n\u0000-\u001f\u007f]/;
const STRIP_CONTROL_CHAR_PATTERN = /[\r\n\u0000-\u001f\u007f]/g;
const ROLE_LABELS: Record<BoardRole, { en: string; zh: string }> = {
  owner: { en: 'Owner', zh: '所有者' },
  editor: { en: 'Editor', zh: '可编辑' },
  commenter: { en: 'Commenter', zh: '可评论' },
  viewer: { en: 'Viewer', zh: '仅查看' },
};

export type EmailNotifierEnv = Record<string, string | undefined>;

export type EmailNotifierConfig = {
  apiKey?: string;
  fromEmail?: string;
  publicAppUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  env?: EmailNotifierEnv;
};

export type EmailSendResult =
  | { sent: true; id?: string }
  | { sent: false; reason: 'disabled' | 'invalid_recipient' | 'api_error' | 'network_error'; status?: number; error?: string };

export type BoardInviteEmailInput = {
  toEmail: string;
  inviterName: string;
  boardTitle?: string | null;
  boardId: string;
  boardOwnerId: string;
  role: BoardRole;
  baseUrl?: string;
};

export type BoardCommentEmailInput = {
  toEmail: string;
  recipientName?: string | null;
  commenterName: string;
  boardTitle?: string | null;
  boardId: string;
  boardOwnerId: string;
  commentBody: string;
  isReply: boolean;
  baseUrl?: string;
};

export type ResendEmailPayload = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

/**
 * Escapes HTML special characters to prevent markup injection and phishing links
 * from attacker-controlled fields such as board titles, display names, or comments.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSingleLine(value: string | null | undefined, fallback: string, maxLength: number): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(STRIP_CONTROL_CHAR_PATTERN, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function truncateCommentSnippet(body: string, maxLength: number = MAX_COMMENT_SNIPPET_LENGTH): string {
  const normalized = body
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function readHeaderValue(
  headers: Headers | Record<string, string | undefined> | undefined,
  name: string,
): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name);
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers as Record<string, string | undefined>)) {
    if (key.toLowerCase() === target && typeof value === 'string') {
      return value;
    }
  }
  return null;
}

/**
 * Strictly validates an application base URL (`http:` or `https:` only, no embedded
 * credentials, no control characters, stripped trailing slash & query/hash).
 */
export function sanitizeBaseUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || HAS_CONTROL_CHAR_PATTERN.test(trimmed) || /\s/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function buildAllowedEmailAppOrigins(env: EmailNotifierEnv = process.env): Set<string> {
  const allowed = new Set<string>();

  const defaultOrigin = sanitizeBaseUrl(DEFAULT_PUBLIC_APP_URL);
  if (defaultOrigin) {
    allowed.add(new URL(defaultOrigin).origin);
  }

  const publicUrl = sanitizeBaseUrl(env.PUBLIC_APP_URL);
  if (publicUrl) {
    allowed.add(new URL(publicUrl).origin);
  }

  const railwayDomain = env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railwayDomain && !/[\s/@\\]/.test(railwayDomain)) {
    const railwayUrl = sanitizeBaseUrl(`https://${railwayDomain}`);
    if (railwayUrl) {
      allowed.add(new URL(railwayUrl).origin);
    }
  }

  const corsRaw = env.CORS_ORIGINS;
  const corsList = corsRaw
    ? corsRaw.split(',').map((entry) => entry.trim()).filter(Boolean)
    : ['http://localhost:5173', 'http://127.0.0.1:5173'];
  for (const candidate of corsList) {
    const safe = sanitizeBaseUrl(candidate);
    if (safe) {
      allowed.add(new URL(safe).origin);
    }
  }

  return allowed;
}

/**
 * Resolves a safe application base URL for email deep links.
 *
 * Precedence:
 * 1. Explicit `PUBLIC_APP_URL` environment variable (always trusted when valid)
 * 2. Request `Origin` header — ONLY if its origin is in the allowed origins set
 * 3. Request `X-Forwarded-Host` (when `TRUSTED_PROXY_HOPS > 0`) or `Host` header —
 *    ONLY if the resulting origin is in the allowed origins set (prevents Host header injection)
 * 4. `RAILWAY_PUBLIC_DOMAIN` (when set)
 * 5. `DEFAULT_PUBLIC_APP_URL` (`https://whiteboard.cattenbox.com`)
 */
export function resolveSafeAppBaseUrl(options: {
  headers?: Headers | Record<string, string | undefined>;
  env?: EmailNotifierEnv;
} = {}): string {
  const env = options.env ?? process.env;

  const configuredPublic = sanitizeBaseUrl(env.PUBLIC_APP_URL);
  if (configuredPublic) {
    return configuredPublic;
  }

  const allowedOrigins = buildAllowedEmailAppOrigins(env);
  const headers = options.headers;

  if (headers) {
    const originHeader = readHeaderValue(headers, 'origin');
    if (originHeader) {
      const safeOrigin = sanitizeBaseUrl(originHeader);
      if (safeOrigin && allowedOrigins.has(new URL(safeOrigin).origin)) {
        return new URL(safeOrigin).origin;
      }
    }

    const trustedHops = readTrustedProxyHops(env.TRUSTED_PROXY_HOPS);
    if (trustedHops > 0) {
      const rawForwardedHost = readHeaderValue(headers, 'x-forwarded-host');
      if (rawForwardedHost) {
        const host = rawForwardedHost.split(',')[0]?.trim();
        if (host && !/[\s/@\\]/.test(host) && !HAS_CONTROL_CHAR_PATTERN.test(host)) {
          const rawProto = readHeaderValue(headers, 'x-forwarded-proto');
          const proto = rawProto?.split(',')[0]?.trim().toLowerCase() || 'https';
          if (proto === 'http' || proto === 'https') {
            const candidate = sanitizeBaseUrl(`${proto}://${host}`);
            if (candidate && allowedOrigins.has(new URL(candidate).origin)) {
              return new URL(candidate).origin;
            }
          }
        }
      }
    }

    const rawHost = readHeaderValue(headers, 'host');
    if (rawHost) {
      const host = rawHost.split(',')[0]?.trim();
      if (host && !/[\s/@\\]/.test(host) && !HAS_CONTROL_CHAR_PATTERN.test(host)) {
        for (const proto of ['https', 'http'] as const) {
          const candidate = sanitizeBaseUrl(`${proto}://${host}`);
          if (candidate && allowedOrigins.has(new URL(candidate).origin)) {
            return new URL(candidate).origin;
          }
        }
      }
    }
  }

  const railwayDomain = env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railwayDomain && !/[\s/@\\]/.test(railwayDomain)) {
    const railwayUrl = sanitizeBaseUrl(`https://${railwayDomain}`);
    if (railwayUrl) {
      return railwayUrl;
    }
  }

  return DEFAULT_PUBLIC_APP_URL;
}

export function isResendConfigured(config: Pick<EmailNotifierConfig, 'apiKey' | 'env'> = {}): boolean {
  const env = config.env ?? process.env;
  const apiKey = (config.apiKey ?? env.RESEND_API_KEY)?.trim();
  return Boolean(apiKey);
}

export function buildBoardDeepLink(
  baseUrl: string | null | undefined,
  boardId: string,
  boardOwnerId: string,
  env: EmailNotifierEnv = process.env,
): string {
  const safeBase = sanitizeBaseUrl(baseUrl) ?? resolveSafeAppBaseUrl({ env });
  return `${safeBase}/boards/${encodeURIComponent(boardId)}?owner=${encodeURIComponent(boardOwnerId)}`;
}

/**
 * Attaches a `.catch()` handler to a background notification promise so a Resend
 * outage, timeout, or upstream lookup failure never breaks an HTTP response and
 * never triggers an unhandled Promise rejection in Bun.
 */
export function dispatchNotificationSafely(
  promise: Promise<unknown>,
  context: Record<string, unknown> = {},
): void {
  void Promise.resolve(promise).catch((err) => {
    logger.warn({ err, ...context }, 'Email notification failed');
  });
}

function formatRoleLabel(role: BoardRole): string {
  const labels = ROLE_LABELS[role] ?? ROLE_LABELS.viewer;
  return `${labels.en} · ${labels.zh}`;
}

function renderEmailShell(options: {
  eyebrow: string;
  heading: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  footerNote: string;
}): string {
  const escapedEyebrow = escapeHtml(options.eyebrow);
  const escapedHeading = escapeHtml(options.heading);
  const escapedCtaLabel = escapeHtml(options.ctaLabel);
  const escapedCtaUrl = escapeHtml(options.ctaUrl);
  const escapedFooter = escapeHtml(options.footerNote);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapedHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 24px 32px;">
              <div style="font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:12px;">
                ${escapedEyebrow}
              </div>
              <h1 style="margin:0 0 16px 0;font-size:20px;line-height:1.35;font-weight:600;color:#0f172a;">
                ${escapedHeading}
              </h1>
              <div style="font-size:14px;line-height:1.6;color:#334155;">
                ${options.bodyHtml}
              </div>
              <div style="margin-top:24px;">
                <a href="${escapedCtaUrl}" style="display:inline-block;background-color:#0f172a;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 20px;border-radius:8px;">
                  ${escapedCtaLabel}
                </a>
              </div>
              <div style="margin-top:20px;padding-top:16px;border-top:1px solid #f1f5f9;font-size:12px;line-height:1.5;color:#64748b;word-break:break-all;">
                If the button does not work, copy this link / 如果按钮无法点击，请复制链接：<br />
                <a href="${escapedCtaUrl}" style="color:#2563eb;text-decoration:underline;">${escapedCtaUrl}</a>
              </div>
            </td>
          </tr>
        </table>
        <div style="max-width:560px;margin-top:14px;font-size:12px;line-height:1.5;color:#94a3b8;text-align:center;">
          ${escapedFooter}
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendResendEmail(
  payload: ResendEmailPayload,
  config: EmailNotifierConfig = {},
): Promise<EmailSendResult> {
  const env = config.env ?? process.env;
  const apiKey = (config.apiKey ?? env.RESEND_API_KEY)?.trim();

  if (!apiKey) {
    logger.debug({ to: payload.to, subject: payload.subject }, 'Resend email skipped: RESEND_API_KEY not set');
    return { sent: false, reason: 'disabled' };
  }

  const toEmail = payload.to.trim().toLowerCase();
  if (!toEmail || HAS_CONTROL_CHAR_PATTERN.test(toEmail) || !SIMPLE_EMAIL_PATTERN.test(toEmail)) {
    logger.debug({ to: payload.to }, 'Resend email skipped: invalid recipient email');
    return { sent: false, reason: 'invalid_recipient' };
  }

  const fromEmail = sanitizeSingleLine(
    config.fromEmail ?? env.RESEND_FROM_EMAIL,
    DEFAULT_RESEND_FROM_EMAIL,
    254,
  );
  const subject = sanitizeSingleLine(payload.subject, 'Cattenbox Whiteboard Notification', 200);
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  const timeoutMs = config.timeoutMs ?? RESEND_REQUEST_TIMEOUT_MS;

  try {
    const response = await fetchImpl(RESEND_API_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject,
        html: payload.html,
        text: payload.text,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const errorText = (await response.text().catch(() => '')).slice(0, 300);
      logger.warn(
        { status: response.status, to: toEmail, errorBody: errorText },
        'Resend API returned non-OK status',
      );
      return {
        sent: false,
        reason: 'api_error',
        status: response.status,
        error: errorText || `HTTP ${response.status}`,
      };
    }

    const data = (await response.json().catch(() => null)) as { id?: unknown } | null;
    return {
      sent: true,
      id: typeof data?.id === 'string' ? data.id : undefined,
    };
  } catch (err) {
    logger.warn({ err, to: toEmail }, 'Resend email request failed');
    return {
      sent: false,
      reason: 'network_error',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function sendBoardInviteEmail(
  input: BoardInviteEmailInput,
  config: EmailNotifierConfig = {},
): Promise<EmailSendResult> {
  const env = config.env ?? process.env;
  const inviterName = sanitizeSingleLine(input.inviterName, 'A teammate', 80);
  const boardTitle = sanitizeSingleLine(input.boardTitle, 'Untitled Board', 120);
  const roleLabel = formatRoleLabel(input.role);
  const deepLink = buildBoardDeepLink(input.baseUrl ?? config.publicAppUrl, input.boardId, input.boardOwnerId, env);

  const subject = `${inviterName} invited you to "${boardTitle}" · 邀请你协作白板`;

  const escapedInviter = escapeHtml(inviterName);
  const escapedTitle = escapeHtml(boardTitle);
  const escapedRole = escapeHtml(roleLabel);

  const html = renderEmailShell({
    eyebrow: 'Cattenbox Whiteboard · 协作邀请',
    heading: `${inviterName} invited you to collaborate`,
    bodyHtml: `
      <p style="margin:0 0 12px 0;">
        <strong>${escapedInviter}</strong> invited you to the board <strong>${escapedTitle}</strong>.
      </p>
      <p style="margin:0 0 16px 0;color:#475569;">
        <strong>${escapedInviter}</strong> 邀请你加入白板「<strong>${escapedTitle}</strong>」。
      </p>
      <div style="display:inline-block;background-color:#f1f5f9;border:1px solid #e2e8f0;border-radius:9999px;padding:4px 12px;font-size:12px;font-weight:600;color:#0f172a;">
        Access / 权限：${escapedRole}
      </div>
    `,
    ctaLabel: 'Open Board · 打开白板',
    ctaUrl: deepLink,
    footerNote: 'Sent by Cattenbox Whiteboard · You received this email because you were invited to a board.',
  });

  const text = [
    `${inviterName} invited you to "${boardTitle}" on Cattenbox Whiteboard.`,
    `${inviterName} 邀请你加入白板「${boardTitle}」。`,
    '',
    `Access / 权限: ${roleLabel}`,
    `Open Board / 打开白板: ${deepLink}`,
  ].join('\n');

  return sendResendEmail(
    {
      to: input.toEmail,
      subject,
      html,
      text,
    },
    config,
  );
}

export async function sendBoardCommentEmail(
  input: BoardCommentEmailInput,
  config: EmailNotifierConfig = {},
): Promise<EmailSendResult> {
  const env = config.env ?? process.env;
  const commenterName = sanitizeSingleLine(input.commenterName, 'A collaborator', 80);
  const recipientName = input.recipientName
    ? sanitizeSingleLine(input.recipientName, '', 80)
    : '';
  const boardTitle = sanitizeSingleLine(input.boardTitle, 'Untitled Board', 120);
  const snippet = truncateCommentSnippet(input.commentBody, MAX_COMMENT_SNIPPET_LENGTH);
  const deepLink = buildBoardDeepLink(input.baseUrl ?? config.publicAppUrl, input.boardId, input.boardOwnerId, env);

  const subject = input.isReply
    ? `${commenterName} replied to a comment on "${boardTitle}" · 回复了评论`
    : `${commenterName} commented on "${boardTitle}" · 发表了新评论`;

  const escapedCommenter = escapeHtml(commenterName);
  const escapedRecipient = recipientName ? escapeHtml(recipientName) : '';
  const escapedTitle = escapeHtml(boardTitle);
  const escapedSnippetHtml = escapeHtml(snippet).replace(/\n/g, '<br />');

  const greetingHtml = escapedRecipient
    ? `<p style="margin:0 0 10px 0;">Hi ${escapedRecipient},</p>`
    : '';

  const actionEn = input.isReply
    ? `<strong>${escapedCommenter}</strong> replied to your comment on <strong>${escapedTitle}</strong>:`
    : `<strong>${escapedCommenter}</strong> added a new comment on <strong>${escapedTitle}</strong>:`;
  const actionZh = input.isReply
    ? `<strong>${escapedCommenter}</strong> 在白板「<strong>${escapedTitle}</strong>」回复了评论：`
    : `<strong>${escapedCommenter}</strong> 在白板「<strong>${escapedTitle}</strong>」发表了新评论：`;

  const html = renderEmailShell({
    eyebrow: input.isReply ? 'Cattenbox Whiteboard · 评论回复' : 'Cattenbox Whiteboard · 白板评论',
    heading: input.isReply
      ? `New reply on ${boardTitle}`
      : `New comment on ${boardTitle}`,
    bodyHtml: `
      ${greetingHtml}
      <p style="margin:0 0 6px 0;">${actionEn}</p>
      <p style="margin:0 0 14px 0;color:#475569;">${actionZh}</p>
      <div style="margin:0;padding:14px 16px;background-color:#f8fafc;border-left:3px solid #0f172a;border-radius:0 8px 8px 0;color:#1e293b;font-size:14px;line-height:1.55;">
        ${escapedSnippetHtml}
      </div>
    `,
    ctaLabel: 'View on Board · 查看白板评论',
    ctaUrl: deepLink,
    footerNote: 'Sent by Cattenbox Whiteboard · You received this email because of comment activity on a shared board.',
  });

  const text = [
    ...(recipientName ? [`Hi ${recipientName},`, ''] : []),
    input.isReply
      ? `${commenterName} replied to a comment on "${boardTitle}":`
      : `${commenterName} commented on "${boardTitle}":`,
    input.isReply
      ? `${commenterName} 在白板「${boardTitle}」回复了评论：`
      : `${commenterName} 在白板「${boardTitle}」发表了新评论：`,
    '',
    `> ${snippet.replace(/\n/g, '\n> ')}`,
    '',
    `View on Board / 查看白板评论: ${deepLink}`,
  ].join('\n');

  return sendResendEmail(
    {
      to: input.toEmail,
      subject,
      html,
      text,
    },
    config,
  );
}
