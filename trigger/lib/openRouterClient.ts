import { AbortTaskRunError } from '@trigger.dev/sdk';
import {
  getOpenRouterModalities,
  readMessageContent,
  readStreamingDelta,
} from '../../server/lib/openRouter';

const DEFAULT_OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_OPENROUTER_TIMEOUT_MS = 85_000;
const RETRYABLE_4XX_OPENROUTER_STATUSES = new Set([408, 429]);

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

    try {
      const parsed = JSON.parse(payloadStr) as unknown;
      const delta = readStreamingDelta(parsed);
      if (delta) {
        accumulated += delta;
        await onChunk(delta);
      }
    } catch {
      // Ignore partial or non-JSON SSE keep-alive frames
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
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
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  };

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
    choices?: Array<{
      message?: {
        images?: Array<{
          image_url?: { url?: string };
          imageUrl?: { url?: string };
        }>;
      };
    }>;
  };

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
