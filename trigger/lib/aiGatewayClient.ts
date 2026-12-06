import { AbortTaskRunError } from '@trigger.dev/sdk';
import { resolveAssetType } from '../../server/assetTypes';
import {
  buildNeonAiChatCompletionsUrl,
  buildNeonAiChatRequestBody,
  buildNeonAiGatewayHeaders,
  buildNeonAiImageRequest,
  extractGatewayErrorDetails,
  extractGatewayImageUrl,
  extractGatewayText,
  getNeonAiGatewayBaseUrl,
  getNeonAiGatewayToken,
  getNeonAiImageModel,
  getNeonAiTextModel,
  parseGatewayErrorText,
  readGatewayStreamingDelta,
  type NeonAiImageReferenceInput,
} from '../../server/lib/neonAiGateway';

const DEFAULT_GATEWAY_TIMEOUT_MS = 85_000;
const DEFAULT_REMOTE_IMAGE_TIMEOUT_MS = 15_000;
const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_REMOTE_IMAGE_REDIRECTS = 3;
const RETRYABLE_4XX_GATEWAY_STATUSES = new Set([408, 429]);
const ALLOWED_REMOTE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

function isNonRetryableGatewayStatus(status: number): boolean {
  return status >= 400 && status < 500 && !RETRYABLE_4XX_GATEWAY_STATUSES.has(status);
}

export type AiGatewayMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type AiGatewayChatRequest = {
  model?: string;
  messages: AiGatewayMessage[];
  temperature?: number;
  reasoningEffort?: string;
  maxTokens?: number;
  responseFormat?: { type: 'json_object' } | Record<string, unknown>;
  parallelToolCalls?: boolean;
  timeoutMs?: number;
  token?: string;
  baseUrl?: string;
  /** Optional full endpoint URL override (mainly for unit tests). */
  apiUrl?: string;
  fetchImpl?: typeof fetch;
  /** Optional streaming chunk callback (e.g., forwarding tokens to `aiTextStream`). */
  onChunk?: (chunk: string) => void | Promise<void>;
};

export type AiGatewayChatResult = {
  content: string;
  model: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
};

export type AiGatewayImageRequest = {
  prompt: string;
  size?: string;
  imageSize?: '512' | '1K' | '2K' | '4K';
  model?: string;
  referenceImages?: NeonAiImageReferenceInput[];
  timeoutMs?: number;
  token?: string;
  baseUrl?: string;
  /** Optional full endpoint URL override (mainly for unit tests). */
  apiUrl?: string;
  fetchImpl?: typeof fetch;
};

export type AiGatewayImageResult = {
  imageUrl: string;
  model: string;
};

export class AiGatewayRetryableError extends Error {
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly errorCode?: string;

  constructor(
    message: string,
    options: { status?: number; retryAfterMs?: number; errorCode?: string } = {},
  ) {
    super(message);
    this.name = 'AiGatewayRetryableError';
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    this.errorCode = options.errorCode;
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

function resolveGatewayToken(explicit?: string): string {
  const token = getNeonAiGatewayToken(explicit);
  if (!token) {
    throw new AbortTaskRunError('NEON_AI_GATEWAY_TOKEN is not configured');
  }
  return token;
}

function resolveGatewayBaseUrl(explicit?: string): string {
  const baseUrl = getNeonAiGatewayBaseUrl(explicit);
  if (!baseUrl) {
    throw new AbortTaskRunError('NEON_AI_GATEWAY_BASE_URL is not configured');
  }
  return baseUrl;
}

async function handleFailedGatewayResponse(response: Response): Promise<never> {
  const rawText = await response.text().catch(() => '');
  const parsed = parseGatewayErrorText(rawText, response.status);
  const codeSuffix = parsed.errorCode && parsed.message !== parsed.errorCode
    ? ` [${parsed.errorCode}]`
    : '';

  if (isNonRetryableGatewayStatus(response.status)) {
    throw new AbortTaskRunError(
      `Neon AI Gateway non-retryable error (${response.status})${codeSuffix}: ${parsed.message}`,
    );
  }

  const retryAfterHeader = response.headers.get('retry-after');
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  const retryHint = retryAfterHeader ? ` (Retry-After: ${retryAfterHeader})` : '';

  throw new AiGatewayRetryableError(
    `Neon AI Gateway transient error (${response.status})${codeSuffix}${retryHint}: ${parsed.message}`,
    {
      status: response.status,
      retryAfterMs,
      errorCode: parsed.errorCode,
    },
  );
}

function throwForGatewayPayloadError(parsed: unknown): void {
  if (!parsed || typeof parsed !== 'object') return;

  const errDetails = extractGatewayErrorDetails(parsed);
  if (errDetails) {
    const code = errDetails.statusCode;
    const errorCodeSuffix =
      errDetails.errorCode && errDetails.message !== errDetails.errorCode
        ? ` [${errDetails.errorCode}]`
        : '';

    if (code !== undefined && isNonRetryableGatewayStatus(code)) {
      throw new AbortTaskRunError(
        `Neon AI Gateway non-retryable error (${code})${errorCodeSuffix}: ${errDetails.message}`,
      );
    }

    const inferredStatus =
      code ?? (errDetails.errorCode === 'REQUEST_LIMIT_EXCEEDED' ? 429 : undefined);

    throw new AiGatewayRetryableError(
      `Neon AI Gateway stream/payload error${inferredStatus !== undefined ? ` (${inferredStatus})` : ''}${errorCodeSuffix}: ${errDetails.message}`,
      {
        status: inferredStatus,
        errorCode: errDetails.errorCode,
      },
    );
  }

  const record = parsed as {
    choices?: Array<{
      finish_reason?: unknown;
      native_finish_reason?: unknown;
    }>;
  };
  const firstChoice = record.choices?.[0];
  if (
    firstChoice?.finish_reason === 'error' ||
    firstChoice?.native_finish_reason === 'error'
  ) {
    throw new AiGatewayRetryableError(
      'Neon AI Gateway completion terminated early with finish_reason="error"',
    );
  }
}

async function consumeSseChatStream(
  response: Response,
  onChunk: (chunk: string) => void | Promise<void>,
): Promise<string> {
  if (!response.body) {
    throw new AiGatewayRetryableError('Neon AI Gateway streaming response had no body');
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

    // Must run outside JSON.parse try/catch so mid-stream gateway errors are never swallowed.
    throwForGatewayPayloadError(parsed);

    const delta = readGatewayStreamingDelta(parsed);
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
        if (err instanceof AbortTaskRunError || err instanceof AiGatewayRetryableError) {
          throw err;
        }
        throw new AiGatewayRetryableError(
          `Neon AI Gateway stream read interrupted: ${err instanceof Error ? err.message : String(err)}`,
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
 * Calls Neon AI Gateway `/v1/chat/completions` with explicit timeout, non-retryable 4xx abort
 * semantics, retryable 429/5xx errors for Trigger.dev backoff (`AC-DW-02`), content-block
 * normalization (`extractGatewayText`), and optional SSE chunk callback.
 */
export async function callAiGatewayChat(
  request: AiGatewayChatRequest,
): Promise<AiGatewayChatResult> {
  const token = resolveGatewayToken(request.token);
  const apiUrl = request.apiUrl
    ? request.apiUrl.trim()
    : buildNeonAiChatCompletionsUrl(resolveGatewayBaseUrl(request.baseUrl));
  const model = getNeonAiTextModel(request.model);
  const timeoutMs = request.timeoutMs ?? DEFAULT_GATEWAY_TIMEOUT_MS;
  const fetchImpl = request.fetchImpl ?? fetch;
  const useStream = typeof request.onChunk === 'function';

  const requestBody = buildNeonAiChatRequestBody({
    model,
    messages: request.messages,
    temperature: request.temperature,
    reasoningEffort: request.reasoningEffort,
    maxTokens: request.maxTokens,
    responseFormat: request.responseFormat,
    parallelToolCalls: request.parallelToolCalls,
    stream: useStream,
  });

  let response: Response;
  try {
    response = await fetchImpl(apiUrl, {
      method: 'POST',
      headers: buildNeonAiGatewayHeaders(token),
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof AbortTaskRunError) throw err;
    throw new AiGatewayRetryableError(
      `Neon AI Gateway network/timeout error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!response.ok) {
    await handleFailedGatewayResponse(response);
  }

  if (useStream && request.onChunk) {
    const content = await consumeSseChatStream(response, request.onChunk);
    if (!content.trim()) {
      throw new AiGatewayRetryableError('Neon AI Gateway returned an empty streamed response');
    }
    return { content, model };
  }

  const data = (await response.json()) as {
    model?: string;
    error?: unknown;
    error_code?: unknown;
    message?: unknown;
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

  throwForGatewayPayloadError(data);

  const content = extractGatewayText(data.choices?.[0]?.message?.content);
  if (!content.trim()) {
    throw new AiGatewayRetryableError('Neon AI Gateway returned empty message content');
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
 * Calls Neon AI Gateway image generation via:
 * - Native Gemini `/gemini/v1beta/models/${model}:generateContent` for `gemini-*` image models
 *   (supports `aspectRatio`, `imageSize`, and optional reference input images), OR
 * - `/v1/chat/completions` for non-Gemini image models.
 * Parses BOTH Gemini `candidates[].content.parts[].inlineData` (skipping `thought: true` drafts)
 * AND Chat Completions `choices[].message.content[]` `image_url` blocks.
 */
export async function callAiGatewayImage(
  request: AiGatewayImageRequest,
): Promise<AiGatewayImageResult> {
  const token = resolveGatewayToken(request.token);
  const model = getNeonAiImageModel(request.model);
  const baseUrl = request.apiUrl ? 'https://placeholder.local' : resolveGatewayBaseUrl(request.baseUrl);
  const timeoutMs = request.timeoutMs ?? DEFAULT_GATEWAY_TIMEOUT_MS;
  const fetchImpl = request.fetchImpl ?? fetch;

  const built = buildNeonAiImageRequest(baseUrl, token, {
    prompt: request.prompt,
    size: request.size,
    imageSize: request.imageSize,
    model,
    referenceImages: request.referenceImages,
  });
  const targetUrl = request.apiUrl ? request.apiUrl.trim() : built.url;

  let response: Response;
  try {
    response = await fetchImpl(targetUrl, {
      ...built.init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof AbortTaskRunError) throw err;
    throw new AiGatewayRetryableError(
      `Neon AI Gateway image network/timeout error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!response.ok) {
    await handleFailedGatewayResponse(response);
  }

  const data = (await response.json()) as {
    model?: string;
    modelVersion?: string;
    error?: unknown;
    error_code?: unknown;
    message?: unknown;
  };

  throwForGatewayPayloadError(data);

  const imageUrl = extractGatewayImageUrl(data);
  if (!imageUrl.trim()) {
    throw new AiGatewayRetryableError('Neon AI Gateway image generation returned no image URL');
  }

  return {
    imageUrl: imageUrl.trim(),
    model: data.model || data.modelVersion || built.model,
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
    throw new AiGatewayRetryableError('Image generation returned empty image URL');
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
      throw new AiGatewayRetryableError(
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
    throw new AiGatewayRetryableError('Failed to download generated image');
  }

  if (!response.ok) {
    if (isNonRetryableGatewayStatus(response.status)) {
      throw new AbortTaskRunError(`Remote image download failed (${response.status})`);
    }
    throw new AiGatewayRetryableError(`Remote image download failed (${response.status})`, {
      status: response.status,
    });
  }

  const bytes = await readResponseBytesWithLimit(response, maxBytes);
  if (bytes.byteLength === 0) {
    throw new AiGatewayRetryableError('Remote image download returned empty body');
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
