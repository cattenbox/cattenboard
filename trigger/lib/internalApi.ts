import { createHmac } from 'node:crypto';
import { AbortTaskRunError } from '@trigger.dev/sdk';
import type {
  InternalJobCommitRequest,
  InternalJobCommitResponse,
  InternalJobContextResponse,
  InternalJobFailRequest,
  InternalJobFailResponse,
} from '../../shared/aiJobs';

export const INTERNAL_TRIGGER_TIMESTAMP_HEADER = 'x-trigger-timestamp';
export const INTERNAL_TRIGGER_SIGNATURE_HEADER = 'x-trigger-signature';

const DEFAULT_INTERNAL_CALLBACK_BASE_URL = 'https://whiteboard-api.cattenbox.com';
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 500;

const NON_RETRYABLE_STATUS_CODES = new Set([400, 401, 402, 403, 404, 409, 413, 422]);
const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504]);

/**
 * Builds the exact canonical HMAC-SHA256 signing string shared with `server/jobs/internalAuth.ts`:
 * `${timestamp}.${method.toUpperCase()}.${pathWithQuery}${rawBody}`
 */
export function buildInternalSignaturePayload(
  timestamp: string,
  method: string,
  pathWithQuery: string,
  rawBody: string,
): string {
  return `${timestamp}.${method.toUpperCase()}.${pathWithQuery}${rawBody}`;
}

/**
 * Computes the `v1=<64-char lowercase hex>` HMAC-SHA256 signature for internal Worker -> API callbacks.
 */
export function signInternalRequest(params: {
  secret: string;
  timestamp: string;
  method: string;
  pathWithQuery: string;
  rawBody: string;
}): string {
  const canonical = buildInternalSignaturePayload(
    params.timestamp,
    params.method,
    params.pathWithQuery,
    params.rawBody,
  );
  const secret = params.secret.trim();
  const digest = createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
  return `v1=${digest}`;
}

export function buildInternalAuthHeaders(params: {
  secret: string;
  method: string;
  pathWithQuery: string;
  rawBody: string;
  timestamp?: string;
}): Record<string, string> {
  const timestamp = params.timestamp ?? String(Date.now());
  const signature = signInternalRequest({
    secret: params.secret.trim(),
    timestamp,
    method: params.method,
    pathWithQuery: params.pathWithQuery,
    rawBody: params.rawBody,
  });

  return {
    [INTERNAL_TRIGGER_TIMESTAMP_HEADER]: timestamp,
    [INTERNAL_TRIGGER_SIGNATURE_HEADER]: signature,
  };
}

export type InternalApiClientOptions = {
  baseUrl?: string;
  secret?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  retryBaseDelayMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

export type InternalApiClient = {
  fetchJobContext: (jobId: string) => Promise<InternalJobContextResponse>;
  commitJobResult: (
    jobId: string,
    body: InternalJobCommitRequest,
  ) => Promise<InternalJobCommitResponse>;
  reportJobFailure: (
    jobId: string,
    body: InternalJobFailRequest,
  ) => Promise<InternalJobFailResponse>;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readErrorText(bodyText: string, status: number): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return `HTTP ${status}`;
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
    // Fall back to raw text snippet
  }
  return trimmed.slice(0, 300);
}

export function createInternalApiClient(
  options: InternalApiClientOptions = {},
): InternalApiClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const retryBaseDelayMs = Math.max(0, options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS);
  const now = options.now ?? (() => Date.now());

  const resolveConfig = () => {
    const baseUrl = (
      options.baseUrl ??
      process.env.INTERNAL_CALLBACK_BASE_URL ??
      DEFAULT_INTERNAL_CALLBACK_BASE_URL
    )
      .trim()
      .replace(/\/+$/, '');
    const secret = (options.secret ?? process.env.TRIGGER_INTERNAL_WEBHOOK_SECRET ?? '').trim();

    if (!baseUrl) {
      throw new AbortTaskRunError('INTERNAL_CALLBACK_BASE_URL is not configured');
    }
    if (!secret) {
      throw new AbortTaskRunError('TRIGGER_INTERNAL_WEBHOOK_SECRET is not configured');
    }
    return { baseUrl, secret };
  };

  async function requestJson<TResponse>(
    method: 'GET' | 'POST',
    relativePath: string,
    body?: unknown,
  ): Promise<TResponse> {
    const { baseUrl, secret } = resolveConfig();
    const normalizedPath = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
    const url = new URL(`${baseUrl}${normalizedPath}`);
    const pathWithQuery = `${url.pathname}${url.search}`;
    const rawBody = method === 'GET' ? '' : JSON.stringify(body ?? {});

    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const authHeaders = buildInternalAuthHeaders({
        secret,
        method,
        pathWithQuery,
        rawBody,
        timestamp: String(now()),
      });

      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...authHeaders,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      };

      let response: Response;
      try {
        response = await fetchImpl(url.toString(), {
          method,
          headers,
          ...(method === 'POST' ? { body: rawBody } : {}),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        if (err instanceof AbortTaskRunError) {
          throw err;
        }
        const normalized = err instanceof Error ? err : new Error(String(err));
        lastError = normalized;

        if (attempt < maxAttempts) {
          await sleep(retryBaseDelayMs * 2 ** (attempt - 1));
          continue;
        }
        throw normalized;
      }

      if (response.ok) {
        return (await response.json()) as TResponse;
      }

      const errorBody = await response.text().catch(() => '');
      const detail = readErrorText(errorBody, response.status);

      if (response.status === 409) {
        let isCanceled = false;
        try {
          const parsed = JSON.parse(errorBody) as { canceled?: unknown };
          isCanceled = parsed.canceled === true;
        } catch {
          // Not JSON; fall through to standard non-retryable 409 AbortTaskRunError
        }
        if (isCanceled) {
          throw new AbortTaskRunError(
            `Internal API ${method} ${pathWithQuery} aborted (job canceled): ${detail}`,
          );
        }
        throw new AbortTaskRunError(
          `Internal API ${method} ${pathWithQuery} failed (409): ${detail}`,
        );
      }

      if (
        NON_RETRYABLE_STATUS_CODES.has(response.status) ||
        (response.status >= 400 && response.status < 500 && !RETRYABLE_STATUS_CODES.has(response.status))
      ) {
        throw new AbortTaskRunError(
          `Internal API ${method} ${pathWithQuery} failed (${response.status}): ${detail}`,
        );
      }

      const err = new Error(
        `Internal API ${method} ${pathWithQuery} failed (${response.status}): ${detail}`,
      );
      lastError = err;

      if (RETRYABLE_STATUS_CODES.has(response.status) && attempt < maxAttempts) {
        await sleep(retryBaseDelayMs * 2 ** (attempt - 1));
        continue;
      }

      // Non-transient server errors (e.g. HTTP 500) fail fast on attempt 1 without multiplying retries.
      throw err;
    }

    throw lastError ?? new Error(`Internal API ${method} ${pathWithQuery} failed`);
  }

  return {
    fetchJobContext(jobId: string) {
      return requestJson<InternalJobContextResponse>(
        'GET',
        `/api/internal/ai-jobs/${encodeURIComponent(jobId)}/context`,
      );
    },
    commitJobResult(jobId: string, body: InternalJobCommitRequest) {
      return requestJson<InternalJobCommitResponse>(
        'POST',
        `/api/internal/ai-jobs/${encodeURIComponent(jobId)}/commit`,
        body,
      );
    },
    reportJobFailure(jobId: string, body: InternalJobFailRequest) {
      return requestJson<InternalJobFailResponse>(
        'POST',
        `/api/internal/ai-jobs/${encodeURIComponent(jobId)}/fail`,
        body,
      );
    },
  };
}

const defaultInternalApiClient = createInternalApiClient();

export function fetchJobContext(jobId: string): Promise<InternalJobContextResponse> {
  return defaultInternalApiClient.fetchJobContext(jobId);
}

export function commitJobResult(
  jobId: string,
  body: InternalJobCommitRequest,
): Promise<InternalJobCommitResponse> {
  return defaultInternalApiClient.commitJobResult(jobId, body);
}

export function reportJobFailure(
  jobId: string,
  body: InternalJobFailRequest,
): Promise<InternalJobFailResponse> {
  return defaultInternalApiClient.reportJobFailure(jobId, body);
}
