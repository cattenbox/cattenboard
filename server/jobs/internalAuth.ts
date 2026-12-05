import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';

export const INTERNAL_TIMESTAMP_HEADER = 'x-trigger-timestamp';
export const INTERNAL_SIGNATURE_HEADER = 'x-trigger-signature';
export const DEFAULT_CLOCK_SKEW_MS = 5 * 60_000;
export const MIN_INTERNAL_SECRET_LENGTH = 16;

const TIMESTAMP_PATTERN = /^\d{10,16}$/;
const SIGNATURE_PATTERN = /^v1=([0-9a-f]{64})$/;

export type InternalSignaturePayloadInput = {
  timestamp: string;
  method: string;
  pathWithQuery: string;
  rawBody: string;
};

export type SignInternalRequestInput = {
  secret: string;
  timestampMs?: number;
  method: string;
  pathWithQuery: string;
  rawBody?: string;
};

export type SignedInternalRequest = {
  timestamp: string;
  signature: string;
  headers: Record<string, string>;
};

export type VerifyInternalRequestInput = {
  secret: string | undefined;
  timestampHeader: string | undefined | null;
  signatureHeader: string | undefined | null;
  method: string;
  pathWithQuery: string;
  rawBody: string;
  nowMs?: number;
  maxSkewMs?: number;
};

export type VerifyInternalRequestResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; error: string };

/**
 * Exact canonical HMAC payload shared verbatim with Trigger.dev Cloud workers
 * (`trigger/lib/internalApi.ts`).
 */
export function buildInternalSignaturePayload(input: {
  timestamp: string;
  method: string;
  pathWithQuery: string; // url.pathname + url.search, e.g. "/api/internal/ai-jobs/job_1/commit"
  rawBody: string; // "" for GET/HEAD, exact UTF-8 body string for POST
}): string {
  return `${input.timestamp}.${input.method.toUpperCase()}.${input.pathWithQuery}${input.rawBody}`;
}

export function extractPathWithQuery(rawUrl: string): string {
  const parsed = new URL(rawUrl, 'http://localhost');
  return `${parsed.pathname}${parsed.search}`;
}

export function signInternalRequest(input: SignInternalRequestInput): SignedInternalRequest {
  const secret = input.secret.trim();
  const timestampMs = input.timestampMs ?? Date.now();
  const timestamp = String(Math.trunc(timestampMs));
  const rawBody = input.rawBody ?? '';
  const payload = buildInternalSignaturePayload({
    timestamp,
    method: input.method,
    pathWithQuery: input.pathWithQuery,
    rawBody,
  });
  const digestHex = createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  const signature = `v1=${digestHex}`;

  return {
    timestamp,
    signature,
    headers: {
      [INTERNAL_TIMESTAMP_HEADER]: timestamp,
      [INTERNAL_SIGNATURE_HEADER]: signature,
    },
  };
}

export function verifyInternalRequest(
  input: VerifyInternalRequestInput,
): VerifyInternalRequestResult {
  const secret = input.secret?.trim() ?? '';
  if (secret.length < MIN_INTERNAL_SECRET_LENGTH) {
    return {
      ok: false,
      status: 503,
      error: 'Internal webhook secret not configured',
    };
  }

  const rawTimestamp = input.timestampHeader?.trim() ?? '';
  if (!TIMESTAMP_PATTERN.test(rawTimestamp)) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid or expired signature timestamp',
    };
  }

  const parsedTimestamp = Number(rawTimestamp);
  const nowMs = input.nowMs ?? Date.now();
  const maxSkewMs = input.maxSkewMs ?? DEFAULT_CLOCK_SKEW_MS;

  if (
    !Number.isFinite(parsedTimestamp) ||
    !Number.isSafeInteger(parsedTimestamp) ||
    !Number.isFinite(nowMs) ||
    !Number.isFinite(maxSkewMs) ||
    maxSkewMs < 0 ||
    Math.abs(nowMs - parsedTimestamp) > maxSkewMs
  ) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid or expired signature timestamp',
    };
  }

  const rawSignature = input.signatureHeader?.trim() ?? '';
  const signatureMatch = SIGNATURE_PATTERN.exec(rawSignature);
  if (!signatureMatch) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid request signature',
    };
  }

  const payload = buildInternalSignaturePayload({
    timestamp: rawTimestamp,
    method: input.method,
    pathWithQuery: input.pathWithQuery,
    rawBody: input.rawBody,
  });

  const expectedHex = createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  const actualBuffer = Buffer.from(signatureMatch[1], 'hex');
  const expectedBuffer = Buffer.from(expectedHex, 'hex');

  if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid request signature',
    };
  }

  return { ok: true };
}

export function verifyHonoInternalRequest(
  c: Context,
  rawBody: string,
  options?: {
    secret?: string;
    nowMs?: number;
    maxSkewMs?: number;
  },
): VerifyInternalRequestResult {
  const pathWithQuery = extractPathWithQuery(c.req.url);
  return verifyInternalRequest({
    secret: options?.secret ?? process.env.TRIGGER_INTERNAL_WEBHOOK_SECRET,
    timestampHeader: c.req.header(INTERNAL_TIMESTAMP_HEADER),
    signatureHeader: c.req.header(INTERNAL_SIGNATURE_HEADER),
    method: c.req.method,
    pathWithQuery,
    rawBody,
    nowMs: options?.nowMs,
    maxSkewMs: options?.maxSkewMs,
  });
}
