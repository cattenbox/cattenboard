import { AbortTaskRunError } from '@trigger.dev/sdk';
import { resolveAssetType } from '../../server/assetTypes';
import {
  getOpenRouterModalities,
  readMessageContent,
  readStreamingDelta,
} from '../../server/lib/openRouter';

const DEFAULT_OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_OPENROUTER_TIMEOUT_MS = 85_000;
const DEFAULT_REMOTE_IMAGE_TIMEOUT_MS = 15_000;
const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_REMOTE_IMAGE_REDIRECTS = 3;
const RETRYABLE_4XX_OPENROUTER_STATUSES = new Set([408, 429]);
const ALLOWED_REMOTE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

function isNonRetryableOpenRouterStatus(status: number): boolean {
  return status >= 400 && status < 500 && !RETRYABLE_4XX_OPENROUTER_STATUSES.has(status);
}

export type OpenRouterMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type OpenRouterChatRequest = {
  model?: string;
  messages: OpenRouterMessage[];
  temperature?: number;
  maxTokens?: number;
  responseFormat?: { type: 'json_object' } | Record<string, unknown>;
  timeoutMs?: number;
  apiKey?: string;
  apiUrl?: string;
  fetchImpl?: typeof fetch;
  /** Optional streaming chunk callback (e.g., forwarding tokens to `aiTextStream`). */
  onChunk?: (chunk: string) => void | Promise<void>;
};

export type OpenRouterChatResult = {
  content: string;
  model: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
};

export type OpenRouterImageRequest = {
  prompt: string;
  size?: string;
  model?: string;
  timeoutMs?: number;
  apiKey?: string;
  apiUrl?: string;
  fetchImpl?: typeof fetch;
};

export type OpenRouterImageResult = {
  imageUrl: string;
  model: string;
};

export class OpenRouterRetryableError extends Error {
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(message: string, options: { status?: number; retryAfterMs?: number } = {}) {
    super(message);
    this.name = 'OpenRouterRetryableError';
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  const numericSeconds = Number(trimmed);
  if (Number.isFinite(numericSeconds) && numericSeconds >= 0) {
    return Math.round(numericSeconds * 1000);
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    return Math.max(0, parsedDateMs - Date.now());
  }

  return undefined;
}

function buildOpenRouterHeaders(apiKey: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
    'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'https://cattenbox.com',
    'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
  };
}

function resolveApiKey(explicit?: string): string {
  const key = (explicit ?? process.env.OPENROUTER_API_KEY ?? '').trim();
  if (!key) {
    throw new AbortTaskRunError('OPENROUTER_API_KEY is not configured');
  }
  return key;
}

async function handleFailedOpenRouterResponse(response: Response): Promise<never> {
  const rawText = await response.text().catch(() => '');
  const snippet = rawText.trim().slice(0, 400) || `HTTP ${response.status}`;

  if (isNonRetryableOpenRouterStatus(response.status)) {
    throw new AbortTaskRunError(
      `OpenRouter non-retryable error (${response.status}): ${snippet}`,
    );
  }

  const retryAfterHeader = response.headers.get('retry-after');
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  const retryHint = retryAfterHeader ? ` (Retry-After: ${retryAfterHeader})` : '';

  throw new OpenRouterRetryableError(
    `OpenRouter transient error (${response.status})${retryHint}: ${snippet}`,
    {
      status: response.status,
      retryAfterMs,
    },
  );
}

function throwForOpenRouterPayloadError(parsed: unknown): void {
  if (!parsed || typeof parsed !== 'object') return;
  const record = parsed as {
    error?: unknown;
    choices?: Array<{
      finish_reason?: unknown;
      native_finish_reason?: unknown;
    }>;
  };

  if (record.error !== undefined && record.error !== null) {
    let code: number | undefined;
    let message = 'OpenRouter returned an error payload';

    if (typeof record.error === 'string' && record.error.trim()) {
      message = record.error.trim().slice(0, 400);
    } else if (typeof record.error === 'object') {
      const errObj = record.error as { code?: unknown; status?: unknown; message?: unknown };
      const rawCode = errObj.code ?? errObj.status;
      if (typeof rawCode === 'number' && Number.isFinite(rawCode)) {
        code = rawCode;
      } else if (typeof rawCode === 'string' && /^\d{3}$/.test(rawCode.trim())) {
        code = Number(rawCode.trim());
      }
      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        message = errObj.message.trim().slice(0, 400);
      } else {
        message = JSON.stringify(record.error).slice(0, 400);
      }
    }

    if (code !== undefined && isNonRetryableOpenRouterStatus(code)) {
      throw new AbortTaskRunError(`OpenRouter non-retryable error (${code}): ${message}`);
    }
    throw new OpenRouterRetryableError(
      `OpenRouter stream/payload error${code !== undefined ? ` (${code})` : ''}: ${message}`,
      { status: code },
    );
  }

  const firstChoice = record.choices?.[0];
  if (
    firstChoice?.finish_reason === 'error' ||
    firstChoice?.native_finish_reason === 'error'
  ) {
    throw new OpenRouterRetryableError(
      'OpenRouter completion terminated early with finish_reason="error"',
    );
  }
}

async function consumeSseChatStream(
  response: Response,
  onChunk: (chunk: string) => void | Promise<void>,
): Promise<string> {
  if (!response.body) {
    throw new OpenRouterRetryableError('OpenRouter streaming response had no body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';

  const processLine = async (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || line.startsWith(':') || !line.startsWith('data:')) return;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr || payloadStr === '[DONE]') return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadStr) as unknown;
    } catch {
      // Ignore partial or non-JSON SSE keep-alive frames
      return;
    }

    // Must run outside JSON.parse try/catch so mid-stream OpenRouter errors are never swallowed.
    throwForOpenRouterPayloadError(parsed);

    const delta = readStreamingDelta(parsed);
    if (delta) {
      accumulated += delta;
      await onChunk(delta);
    }
  };

  try {
    while (true) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } catch (err) {
        if (err instanceof AbortTaskRunError || err instanceof OpenRouterRetryableError) {
          throw err;
        }
        throw new OpenRouterRetryableError(
          `OpenRouter stream read interrupted: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (readResult.done) break;
      buffer += decoder.decode(readResult.value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        await processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      await processLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  return accumulated;
}

/**
 * Calls OpenRouter chat completions with explicit timeout, non-retryable 4xx abort semantics,
 * retryable 429/5xx errors for Trigger.dev backoff (`AC-DW-02`), and optional SSE chunk callback.
 */
export async function callOpenRouterChat(
  request: OpenRouterChatRequest,
): Promise<OpenRouterChatResult> {
  const apiKey = resolveApiKey(request.apiKey);
  const apiUrl = request.apiUrl ?? process.env.OPENROUTER_API_URL ?? DEFAULT_OPENROUTER_URL;
  const model = request.model ?? process.env.OPENROUTER_TEXT_MODEL ?? 'google/gemini-2.5-flash';
  const timeoutMs = request.timeoutMs ?? DEFAULT_OPENROUTER_TIMEOUT_MS;
  const fetchImpl = request.fetchImpl ?? fetch;
  const useStream = typeof request.onChunk === 'function';

  let response: Response;
  try {
    response = await fetchImpl(apiUrl, {
      method: 'POST',
      headers: buildOpenRouterHeaders(apiKey),
      body: JSON.stringify({
        model,
        messages: request.messages,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
        ...(request.responseFormat ? { response_format: request.responseFormat } : {}),
        stream: useStream,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof AbortTaskRunError) throw err;
    throw new OpenRouterRetryableError(
      `OpenRouter network/timeout error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!response.ok) {
    await handleFailedOpenRouterResponse(response);
  }

  if (useStream && request.onChunk) {
    const content = await consumeSseChatStream(response, request.onChunk);
    if (!content.trim()) {
      throw new OpenRouterRetryableError('OpenRouter returned an empty streamed response');
    }
    return { content, model };
  }

  const data = (await response.json()) as {
    model?: string;
    error?: unknown;
    choices?: Array<{
      finish_reason?: unknown;
      native_finish_reason?: unknown;
      message?: { content?: unknown };
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  };

  throwForOpenRouterPayloadError(data);

  const content = readMessageContent(data.choices?.[0]?.message?.content);
  if (!content.trim()) {
    throw new OpenRouterRetryableError('OpenRouter returned empty message content');
  }

  return {
    content,
    model: data.model || model,
    ...(data.usage
      ? {
          usage: {
            promptTokens: data.usage.prompt_tokens,
            completionTokens: data.usage.completion_tokens,
            totalTokens: data.usage.total_tokens,
          },
        }
      : {}),
  };
}

/**
 * Calls OpenRouter image generation with the same timeout and 4xx vs 429/5xx retry semantics.
 */
export async function callOpenRouterImage(
  request: OpenRouterImageRequest,
): Promise<OpenRouterImageResult> {
  const apiKey = resolveApiKey(request.apiKey);
  const apiUrl = request.apiUrl ?? process.env.OPENROUTER_API_URL ?? DEFAULT_OPENROUTER_URL;
  const model =
    request.model ?? process.env.OPENROUTER_IMAGE_MODEL ?? 'google/gemini-2.5-flash-image';
  const timeoutMs = request.timeoutMs ?? DEFAULT_OPENROUTER_TIMEOUT_MS;
  const fetchImpl = request.fetchImpl ?? fetch;
  const aspectRatio =
    request.size === '1024x1536' ? '2:3' : request.size === '1536x1024' ? '3:2' : '1:1';

  let response: Response;
  try {
    response = await fetchImpl(apiUrl, {
      method: 'POST',
      headers: buildOpenRouterHeaders(apiKey),
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: request.prompt }],
        modalities: getOpenRouterModalities(),
        image_config: {
          aspect_ratio: aspectRatio,
        },
        stream: false,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof AbortTaskRunError) throw err;
    throw new OpenRouterRetryableError(
      `OpenRouter image network/timeout error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!response.ok) {
    await handleFailedOpenRouterResponse(response);
  }

  const data = (await response.json()) as {
    model?: string;
    error?: unknown;
    choices?: Array<{
      finish_reason?: unknown;
      native_finish_reason?: unknown;
      message?: {
        images?: Array<{
          image_url?: { url?: string };
          imageUrl?: { url?: string };
        }>;
      };
    }>;
  };

  throwForOpenRouterPayloadError(data);

  const firstImage = data.choices?.[0]?.message?.images?.[0];
  const imageUrl = firstImage?.image_url?.url ?? firstImage?.imageUrl?.url ?? '';

  if (!imageUrl.trim()) {
    throw new OpenRouterRetryableError('OpenRouter image generation returned no image URL');
  }

  return {
    imageUrl: imageUrl.trim(),
    model: data.model || model,
  };
}

// ── Public HTTPS Image Fetch & Data-URL Conversion (SSRF-safe) ──

function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function isBlockedIpHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!clean) return true;

  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean === 'metadata.google.internal' ||
    clean === 'metadata.goog'
  ) {
    return true;
  }

  // Decimal/hex single-integer IPv4 literal
  if (/^\d+$/.test(clean) || /^0x[0-9a-f]+$/i.test(clean)) {
    const num = Number(clean);
    if (!Number.isFinite(num) || num < 0 || num > 0xffffffff) return true;
    return isBlockedIpv4Octets(
      (num >>> 24) & 0xff,
      (num >>> 16) & 0xff,
      (num >>> 8) & 0xff,
      num & 0xff,
    );
  }

  // Dotted IPv4 literal
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean)) {
    const parts = clean.split('.').map((p) => Number(p));
    return isBlockedIpv4Octets(parts[0], parts[1], parts[2], parts[3]);
  }

  // IPv6 literal
  if (clean.includes(':')) {
    if (clean === '::' || clean === '::1' || clean === '0:0:0:0:0:0:0:1') return true;
    // IPv4-mapped IPv6 dotted quad (::ffff:169.254.169.254)
    const v4Dotted = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
    if (v4Dotted) {
      return isBlockedIpv4Octets(
        Number(v4Dotted[1]),
        Number(v4Dotted[2]),
        Number(v4Dotted[3]),
        Number(v4Dotted[4]),
      );
    }
    // IPv4-mapped IPv6 hex (::ffff:a9fe:a9fe)
    const v4Hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(clean);
    if (v4Hex) {
      const hi = parseInt(v4Hex[1], 16);
      const lo = parseInt(v4Hex[2], 16);
      return isBlockedIpv4Octets((hi >>> 8) & 0xff, hi & 0xff, (lo >>> 8) & 0xff, lo & 0xff);
    }
    const firstHextet = clean.split(':')[0] || '0';
    const firstVal = parseInt(firstHextet, 16);
    if (Number.isFinite(firstVal)) {
      if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
      if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
      if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    }
  }

  return false;
}

/**
 * Validates that a remote image URL is a public `https:` URL and blocks SSRF targets
 * (non-HTTPS, credentials, localhost, RFC1918, loopback, link-local `169.254.x.x`, IPv6 ULA/link-local).
 */
export function validatePublicHttpsImageUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AbortTaskRunError('Image generation returned a malformed image URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new AbortTaskRunError(
      `Blocked non-HTTPS image URL protocol "${parsed.protocol}" for SSRF protection`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new AbortTaskRunError('Blocked image URL containing embedded credentials');
  }
  if (isBlockedIpHostname(parsed.hostname)) {
    throw new AbortTaskRunError(
      `Blocked private or internal image URL host "${parsed.hostname}" for SSRF protection`,
    );
  }
  return parsed;
}

function sniffImageMimeFromMagicBytes(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function normalizeDeclaredImageMime(contentTypeHeader: string | null): string | null {
  if (!contentTypeHeader) return null;
  const base = contentTypeHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!base) return null;
  if (base === 'image/jpg') return 'image/jpeg';
  return base;
}

async function readResponseBytesWithLimit(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const declaredLen = response.headers.get('content-length');
  if (declaredLen) {
    const parsedLen = Number(declaredLen);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      throw new AbortTaskRunError(
        `Remote image exceeds maximum allowed size of ${maxBytes} bytes`,
      );
    }
  }

  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new AbortTaskRunError(
        `Remote image exceeds maximum allowed size of ${maxBytes} bytes`,
      );
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new AbortTaskRunError(
          `Remote image exceeds maximum allowed size of ${maxBytes} bytes`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

/**
 * Normalizes an image result URL into a validated `data:image/<mime>;base64,...` URI.
 * - `data:` URIs are validated via `resolveAssetType(..., { kind: 'image' })`.
 * - `https://` URLs are SSRF-validated, fetched with a 15s timeout & 10 MB cap,
 *   verified via `Content-Type` / magic bytes, and encoded as `data:<mime>;base64,...`.
 */
export async function normalizeImageUrlToDataUrl(
  rawImageUrl: string,
  options: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    maxBytes?: number;
  } = {},
): Promise<{ dataUrl: string; mimeType: string; sizeBytes: number }> {
  const trimmed = rawImageUrl.trim();
  if (!trimmed) {
    throw new OpenRouterRetryableError('Image generation returned empty image URL');
  }

  if (trimmed.startsWith('data:')) {
    const assetType = resolveAssetType(trimmed, { kind: 'image' });
    if (!assetType) {
      throw new AbortTaskRunError('Image generation returned unsupported or invalid data URL');
    }
    const base64Part = trimmed.replace(/^data:[^;]+;base64,/i, '');
    const sizeBytes = Math.floor((base64Part.replace(/=+$/, '').length * 3) / 4);
    return {
      dataUrl: trimmed,
      mimeType: assetType.mimeType,
      sizeBytes,
    };
  }

  let currentUrl = validatePublicHttpsImageUrl(trimmed);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REMOTE_IMAGE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_REMOTE_IMAGE_BYTES;

  let response: Response | null = null;
  for (let redirects = 0; redirects <= MAX_REMOTE_IMAGE_REDIRECTS; redirects += 1) {
    try {
      response = await fetchImpl(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err instanceof AbortTaskRunError) throw err;
      throw new OpenRouterRetryableError(
        `Failed to download generated image: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      if (!location || redirects === MAX_REMOTE_IMAGE_REDIRECTS) {
        throw new AbortTaskRunError('Remote image URL exceeded allowed redirects');
      }
      currentUrl = validatePublicHttpsImageUrl(new URL(location, currentUrl).toString());
      continue;
    }
    break;
  }

  if (!response) {
    throw new OpenRouterRetryableError('Failed to download generated image');
  }

  if (!response.ok) {
    if (isNonRetryableOpenRouterStatus(response.status)) {
      throw new AbortTaskRunError(`Remote image download failed (${response.status})`);
    }
    throw new OpenRouterRetryableError(`Remote image download failed (${response.status})`, {
      status: response.status,
    });
  }

  const bytes = await readResponseBytesWithLimit(response, maxBytes);
  if (bytes.byteLength === 0) {
    throw new OpenRouterRetryableError('Remote image download returned empty body');
  }

  const declaredMime = normalizeDeclaredImageMime(response.headers.get('content-type'));
  const sniffedMime = sniffImageMimeFromMagicBytes(bytes);

  // Reject explicitly dangerous/non-image Content-Types (e.g. text/html, image/svg+xml)
  if (
    declaredMime &&
    declaredMime !== 'application/octet-stream' &&
    declaredMime !== 'binary/octet-stream' &&
    !ALLOWED_REMOTE_IMAGE_MIMES.has(declaredMime)
  ) {
    throw new AbortTaskRunError(
      `Remote image returned unsupported Content-Type "${declaredMime}"`,
    );
  }

  const resolvedMime =
    sniffedMime ??
    (declaredMime && ALLOWED_REMOTE_IMAGE_MIMES.has(declaredMime) ? declaredMime : null);

  if (!resolvedMime || !ALLOWED_REMOTE_IMAGE_MIMES.has(resolvedMime)) {
    throw new AbortTaskRunError(
      'Remote image payload is not a supported image format (png/jpeg/webp/gif)',
    );
  }

  const dataUrl = `data:${resolvedMime};base64,${Buffer.from(bytes).toString('base64')}`;
  const assetType = resolveAssetType(dataUrl, { kind: 'image' });
  if (!assetType) {
    throw new AbortTaskRunError('Converted remote image failed asset type verification');
  }

  return {
    dataUrl,
    mimeType: assetType.mimeType,
    sizeBytes: bytes.byteLength,
  };
}
