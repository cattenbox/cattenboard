export const DEFAULT_NEON_AI_TEXT_MODEL = 'gemini-3-flash';
export const DEFAULT_NEON_AI_IMAGE_MODEL = 'gemini-3-1-flash-image';

const OPENROUTER_ONLY_BODY_KEYS = new Set([
  'provider',
  'transforms',
  'route',
  'modalities',
  'image_config',
]);

const MODELS_DISALLOWING_TEMPERATURE_AND_REASONING_EFFORT = new Set([
  'gemini-4-argon',
  'gemini-4-carbon',
]);

export type NeonAiGatewayConfig = {
  baseUrl: string;
  token: string;
};

export type NeonAiImageReferenceInput = {
  mimeType: string;
  base64: string;
};

export type NeonAiImageRequestInput = {
  prompt: string;
  size?: string;
  imageSize?: '512' | '1K' | '2K' | '4K';
  model?: string;
  referenceImages?: NeonAiImageReferenceInput[];
};

export type GatewayErrorDetails = {
  message: string;
  errorCode?: string;
  statusCode?: number;
};

export type PreservedGatewayHttpStatus = 401 | 403 | 413 | 429 | 502;

/**
 * Normalizes `NEON_AI_GATEWAY_BASE_URL` by stripping trailing slashes and any accidental
 * `/v1` suffix so both `/v1/chat/completions` and `/gemini/v1beta/...` paths are always valid.
 */
export function normalizeNeonAiGatewayBaseUrl(rawUrl: string | undefined | null): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return '';
  return trimmed
    .replace(/\/+$/, '')
    .replace(/\/v1$/i, '')
    .replace(/\/+$/, '');
}

export function getNeonAiGatewayBaseUrl(
  explicit?: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return normalizeNeonAiGatewayBaseUrl(explicit ?? env.NEON_AI_GATEWAY_BASE_URL);
}

export function getNeonAiGatewayToken(
  explicit?: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return (explicit ?? env.NEON_AI_GATEWAY_TOKEN ?? '').trim();
}

export function getNeonAiGatewayConfig(
  overrides: { baseUrl?: string; token?: string } = {},
  env: Record<string, string | undefined> = process.env,
): NeonAiGatewayConfig | null {
  const baseUrl = getNeonAiGatewayBaseUrl(overrides.baseUrl, env);
  const token = getNeonAiGatewayToken(overrides.token, env);
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
}

/**
 * Resolves the Neon AI Gateway text model.
 * Intentionally NEVER falls back to `OPENROUTER_TEXT_MODEL` because vendor-prefixed
 * OpenRouter slugs (e.g. `deepseek/deepseek-v4-flash`) are rejected with `400 unknown model`.
 */
export function getNeonAiTextModel(
  explicit?: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = (explicit ?? env.NEON_AI_TEXT_MODEL ?? '').trim();
  return configured || DEFAULT_NEON_AI_TEXT_MODEL;
}

/**
 * Resolves the Neon AI Gateway image model.
 * Intentionally NEVER falls back to `OPENROUTER_IMAGE_MODEL` because vendor-prefixed
 * OpenRouter slugs (e.g. `bytedance-seed/seedream-4.5`) are rejected with `400 unknown model`.
 */
export function getNeonAiImageModel(
  explicit?: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = (explicit ?? env.NEON_AI_IMAGE_MODEL ?? '').trim();
  return configured || DEFAULT_NEON_AI_IMAGE_MODEL;
}

export function buildNeonAiChatCompletionsUrl(baseUrl: string): string {
  const normalized = normalizeNeonAiGatewayBaseUrl(baseUrl);
  return `${normalized}/v1/chat/completions`;
}

export function buildNeonAiGeminiGenerateContentUrl(baseUrl: string, model: string): string {
  const normalized = normalizeNeonAiGatewayBaseUrl(baseUrl);
  return `${normalized}/gemini/v1beta/models/${encodeURIComponent(model.trim())}:generateContent`;
}

export function buildNeonAiGatewayHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export function isGeminiImageModel(model: string): boolean {
  return model.trim().toLowerCase().startsWith('gemini-');
}

export function mapImageSizeToAspectRatio(size?: string): string {
  if (size === '1024x1536') return '2:3';
  if (size === '1536x1024') return '3:2';
  return '1:1';
}

/**
 * Sanitizes a `/v1/chat/completions` payload for Neon AI Gateway compatibility:
 * - Strips OpenRouter-only body fields (`provider`, `transforms`, `route`, `modalities`, `image_config`).
 * - Never sends `parallel_tool_calls: false` (Gemini models on Neon AI Gateway reject it with 400).
 * - Omits `temperature` and `reasoning_effort` for `gemini-4-argon` and `gemini-4-carbon`.
 */
export function sanitizeNeonAiChatRequestBody(
  body: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  const modelName = typeof body.model === 'string' ? body.model.trim().toLowerCase() : '';
  const disallowTempAndReasoning =
    MODELS_DISALLOWING_TEMPERATURE_AND_REASONING_EFFORT.has(modelName);

  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    if (OPENROUTER_ONLY_BODY_KEYS.has(key)) continue;
    if (key === 'parallel_tool_calls' && value === false) continue;
    if (disallowTempAndReasoning && (key === 'temperature' || key === 'reasoning_effort')) {
      continue;
    }
    sanitized[key] = value;
  }

  return sanitized;
}

export type NeonAiChatBodyInput = {
  model?: string;
  messages: Array<{ role: string; content: unknown }>;
  temperature?: number;
  reasoningEffort?: string;
  maxTokens?: number;
  responseFormat?: { type: 'json_object' } | Record<string, unknown>;
  stream?: boolean;
  parallelToolCalls?: boolean;
};

export function buildNeonAiChatRequestBody(input: NeonAiChatBodyInput): Record<string, unknown> {
  const model = getNeonAiTextModel(input.model);
  return sanitizeNeonAiChatRequestBody({
    model,
    messages: input.messages,
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    ...(input.reasoningEffort !== undefined ? { reasoning_effort: input.reasoningEffort } : {}),
    ...(input.maxTokens !== undefined ? { max_tokens: input.maxTokens } : {}),
    ...(input.responseFormat ? { response_format: input.responseFormat } : {}),
    ...(input.parallelToolCalls !== undefined
      ? { parallel_tool_calls: input.parallelToolCalls }
      : {}),
    ...(input.stream !== undefined ? { stream: input.stream } : {}),
  });
}

export function buildNeonAiImageRequest(
  baseUrl: string,
  token: string,
  input: NeonAiImageRequestInput,
): {
  url: string;
  model: string;
  route: 'gemini_generate_content' | 'chat_completions';
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
  };
} {
  const model = getNeonAiImageModel(input.model);
  const headers = buildNeonAiGatewayHeaders(token);

  if (isGeminiImageModel(model)) {
    const aspectRatio = mapImageSizeToAspectRatio(input.size);
    const imageSize = input.imageSize ?? '1K';
    const parts: Array<Record<string, unknown>> = [];

    if (Array.isArray(input.referenceImages)) {
      for (const ref of input.referenceImages) {
        if (ref && typeof ref.base64 === 'string' && ref.base64.trim()) {
          parts.push({
            inlineData: {
              mimeType: ref.mimeType || 'image/png',
              data: ref.base64.trim(),
            },
          });
        }
      }
    }
    parts.push({ text: input.prompt });

    return {
      url: buildNeonAiGeminiGenerateContentUrl(baseUrl, model),
      model,
      route: 'gemini_generate_content',
      init: {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseModalities: ['TEXT', 'IMAGE'],
            imageConfig: {
              imageSize,
              aspectRatio,
            },
          },
        }),
      },
    };
  }

  return {
    url: buildNeonAiChatCompletionsUrl(baseUrl),
    model,
    route: 'chat_completions',
    init: {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: input.prompt }],
      }),
    },
  };
}

/**
 * Normalizes Neon AI Gateway `message.content` and streamed `delta.content` payloads.
 * Handles both plain strings and typed content-block arrays returned by Gemini / Claude
 * reasoning models, extracting ONLY `type: 'text'` blocks so reasoning traces never leak
 * into output or break JSON parsing.
 */
export function extractGatewayText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';

  let result = '';
  for (const block of content) {
    if (
      block &&
      typeof block === 'object' &&
      (block as { type?: unknown }).type === 'text' &&
      typeof (block as { text?: unknown }).text === 'string'
    ) {
      result += (block as { text: string }).text;
    }
  }
  return result;
}

export function readGatewayStreamingDelta(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';

  const choice = (
    payload as {
      choices?: Array<{
        delta?: { content?: unknown };
        message?: { content?: unknown };
      }>;
    }
  ).choices?.[0];

  return extractGatewayText(choice?.delta?.content ?? choice?.message?.content);
}

/**
 * Extracts a generated image data URL or remote image URL from either:
 * 1. Gemini native `generateContent` responses (`candidates[].content.parts[].inlineData`, skipping `thought: true`), OR
 * 2. Chat Completions responses (`choices[].message.content[]` `image_url` blocks or `choices[].message.images[]`).
 */
export function extractGatewayImageUrl(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const record = payload as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          thought?: unknown;
          inlineData?: { mimeType?: unknown; data?: unknown };
          inline_data?: { mime_type?: unknown; mimeType?: unknown; data?: unknown };
        }>;
      };
    }>;
    choices?: Array<{
      message?: {
        content?: unknown;
        images?: Array<{
          image_url?: { url?: unknown };
          imageUrl?: { url?: unknown };
        }>;
      };
    }>;
  };

  if (Array.isArray(record.candidates)) {
    for (const candidate of record.candidates) {
      const parts = candidate?.content?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (!part || typeof part !== 'object' || part.thought === true) continue;
        const inline = part.inlineData ?? part.inline_data;
        if (!inline || typeof inline !== 'object') continue;
        const data = typeof inline.data === 'string' ? inline.data.trim() : '';
        if (!data) continue;
        const rawMime =
          typeof (inline as { mimeType?: unknown }).mimeType === 'string'
            ? (inline as { mimeType: string }).mimeType.trim()
            : typeof (inline as { mime_type?: unknown }).mime_type === 'string'
              ? (inline as { mime_type: string }).mime_type.trim()
              : '';
        const mimeType = rawMime || 'image/png';
        return `data:${mimeType};base64,${data}`;
      }
    }
  }

  if (Array.isArray(record.choices)) {
    for (const choice of record.choices) {
      const content = choice?.message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== 'object') continue;
          const item = block as {
            type?: unknown;
            image_url?: string | { url?: unknown };
            imageUrl?: string | { url?: unknown };
          };
          if (item.type !== 'image_url') continue;
          const rawUrl =
            typeof item.image_url === 'string'
              ? item.image_url
              : typeof item.image_url?.url === 'string'
                ? item.image_url.url
                : typeof item.imageUrl === 'string'
                  ? item.imageUrl
                  : typeof item.imageUrl?.url === 'string'
                    ? item.imageUrl.url
                    : '';
          if (rawUrl.trim()) return rawUrl.trim();
        }
      }

      const images = choice?.message?.images;
      if (Array.isArray(images)) {
        for (const image of images) {
          const rawUrl =
            typeof image?.image_url?.url === 'string'
              ? image.image_url.url
              : typeof image?.imageUrl?.url === 'string'
                ? image.imageUrl.url
                : '';
          if (rawUrl.trim()) return rawUrl.trim();
        }
      }
    }
  }

  return '';
}

export function extractJsonObject(text: string): string {
  const cleaned = text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  return start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
}

function parseNumericStatusCode(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 100 && value <= 599) {
    return value;
  }
  if (typeof value === 'string' && /^\d{3}$/.test(value.trim())) {
    return Number(value.trim());
  }
  return undefined;
}

/**
 * Extracts error details from both Neon AI Gateway error JSON shapes:
 * 1. Gateway errors: `{ "error": { "message": "unknown model ..." } }` (or string `error`)
 * 2. Quota / Databricks upstream errors: `{ "error_code": "REQUEST_LIMIT_EXCEEDED", "message": "..." }`
 */
export function extractGatewayErrorDetails(
  payload: unknown,
  options: { allowBareMessage?: boolean } = {},
): GatewayErrorDetails | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as {
    error?: unknown;
    error_code?: unknown;
    message?: unknown;
    status?: unknown;
    code?: unknown;
  };

  if (record.error !== undefined && record.error !== null) {
    if (typeof record.error === 'string' && record.error.trim()) {
      return { message: record.error.trim().slice(0, 400) };
    }
    if (typeof record.error === 'object') {
      const errObj = record.error as {
        message?: unknown;
        code?: unknown;
        status?: unknown;
        type?: unknown;
      };
      const statusCode = parseNumericStatusCode(errObj.code ?? errObj.status);
      const errorCode =
        typeof errObj.code === 'string' && !/^\d{3}$/.test(errObj.code.trim()) && errObj.code.trim()
          ? errObj.code.trim()
          : typeof errObj.type === 'string' && errObj.type.trim()
            ? errObj.type.trim()
            : undefined;
      const message =
        typeof errObj.message === 'string' && errObj.message.trim()
          ? errObj.message.trim().slice(0, 400)
          : errorCode || JSON.stringify(record.error).slice(0, 400);
      return {
        message,
        ...(errorCode ? { errorCode } : {}),
        ...(statusCode !== undefined ? { statusCode } : {}),
      };
    }
  }

  const flatErrorCode =
    typeof record.error_code === 'string' && record.error_code.trim()
      ? record.error_code.trim()
      : undefined;
  const flatMessage =
    typeof record.message === 'string' && record.message.trim()
      ? record.message.trim().slice(0, 400)
      : undefined;

  if (flatErrorCode) {
    const statusCode = parseNumericStatusCode(record.status ?? record.code);
    return {
      message: flatMessage || flatErrorCode,
      errorCode: flatErrorCode,
      ...(statusCode !== undefined ? { statusCode } : {}),
    };
  }

  if (options.allowBareMessage && flatMessage) {
    const statusCode = parseNumericStatusCode(record.status ?? record.code);
    return {
      message: flatMessage,
      ...(statusCode !== undefined ? { statusCode } : {}),
    };
  }

  return null;
}

export function parseGatewayErrorText(rawText: string, httpStatus: number): GatewayErrorDetails {
  const trimmed = rawText.trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const extracted = extractGatewayErrorDetails(parsed, { allowBareMessage: true });
      if (extracted) return extracted;
    } catch {
      // Fall through to plain text snippet
    }
    return { message: trimmed.slice(0, 400) };
  }
  return { message: `HTTP ${httpStatus}` };
}

export function resolveGatewayErrorHttpStatus(upstreamStatus: number): PreservedGatewayHttpStatus {
  if (
    upstreamStatus === 401 ||
    upstreamStatus === 403 ||
    upstreamStatus === 413 ||
    upstreamStatus === 429 ||
    upstreamStatus === 502
  ) {
    return upstreamStatus;
  }
  return 502;
}
