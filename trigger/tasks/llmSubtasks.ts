import { metadata, task } from '@trigger.dev/sdk';
import { normalizeGeneratedDiagramContent } from '../../server/lib/diagram';
import { extractJsonObject } from '../../server/lib/neonAiGateway';
import {
  callAiGatewayChat,
  callAiGatewayImage,
  normalizeImageUrlToDataUrl,
  type AiGatewayChatResult,
  type AiGatewayImageResult,
  type AiGatewayMessage,
} from '../lib/aiGatewayClient';
import { aiImageQueue, llmFreeQueue } from '../queues';
import { aiTextStream } from '../streams';

export const DEFAULT_AI_RETRY_POLICY = {
  maxAttempts: 3,
  factor: 2,
  minTimeoutInMs: 1500,
  maxTimeoutInMs: 30_000,
  randomize: true,
} as const;

export const LLM_COMPLETE_TASK_CONFIG = {
  id: 'llm-complete' as const,
  queue: llmFreeQueue,
  machine: 'small-1x' as const,
  maxDuration: 90,
  retry: DEFAULT_AI_RETRY_POLICY,
} as const;

export const LLM_GENERATE_IMAGE_TASK_CONFIG = {
  id: 'llm-generate-image' as const,
  queue: aiImageQueue,
  machine: 'small-1x' as const,
  maxDuration: 180,
  retry: DEFAULT_AI_RETRY_POLICY,
} as const;

export type LlmResponseValidationMode =
  | 'json_object'
  | 'diagram_json'
  | 'cluster_json'
  | 'article_json'
  | 'non_empty_text';

export type LlmCompleteSubtaskPayload = {
  jobId: string;
  round: number;
  messages: AiGatewayMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: { type: 'json_object' } | Record<string, unknown>;
  responseValidation?: LlmResponseValidationMode;
  timeoutMs?: number;
  /** When true, routes to `llm-premium` with priority 300; otherwise `llm-free` with priority 0. */
  isPremium?: boolean;
  /** When true, streams Neon AI Gateway SSE chunks to the parent run's `aiTextStream`. */
  streamToParent?: boolean;
};

export type LlmCompleteSubtaskOutput = AiGatewayChatResult;

export type LlmGenerateImageSubtaskPayload = {
  jobId: string;
  prompt: string;
  size?: string;
  model?: string;
  timeoutMs?: number;
  isPremium?: boolean;
};

export type LlmGenerateImageSubtaskOutput = AiGatewayImageResult;

export type LlmSubtaskDeps = {
  callChat?: typeof callAiGatewayChat;
  callImage?: typeof callAiGatewayImage;
  fetchImage?: typeof fetch;
  appendStream?: (chunk: string) => Promise<void>;
};

/**
 * Validates LLM completion text BEFORE returning/caching under `idempotencyKey` so
 * truncated or empty structured outputs trigger a clean subtask retry rather than
 * poisoning all parent retries with corrupt cached output.
 */
export function validateLlmCompletionOutput(
  content: string,
  mode?: LlmResponseValidationMode,
): void {
  const trimmed = typeof content === 'string' ? content.trim() : '';
  if (!trimmed) {
    throw new Error('Model returned incomplete or invalid structured output: empty completion');
  }

  if (!mode) return;

  if (mode === 'non_empty_text') {
    if (trimmed === '{}' || trimmed === '[]') {
      throw new Error('Model returned incomplete or invalid structured output: empty object');
    }
    return;
  }

  const extracted = extractJsonObject(trimmed);
  let parsed: unknown;
  try {
    parsed = JSON.parse(extracted);
  } catch (err) {
    throw new Error(
      `Model returned incomplete or invalid structured output: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Model returned incomplete or invalid structured output: expected JSON object');
  }

  const record = parsed as Record<string, unknown>;

  if (mode === 'json_object') {
    if (Object.keys(record).length === 0) {
      throw new Error('Model returned incomplete or invalid structured output: empty JSON object');
    }
    return;
  }

  if (mode === 'diagram_json') {
    if (!normalizeGeneratedDiagramContent(record)) {
      throw new Error('Model returned incomplete or invalid structured output: invalid diagram JSON');
    }
    return;
  }

  if (mode === 'cluster_json') {
    if (!Array.isArray(record.clusters) || record.clusters.length === 0) {
      throw new Error('Model returned incomplete or invalid structured output: missing clusters');
    }
    return;
  }

  if (mode === 'article_json') {
    const hasMarkdown = typeof record.markdown === 'string' && record.markdown.trim().length > 0;
    const hasContent = typeof record.content === 'string' && record.content.trim().length > 0;
    if (!hasMarkdown && !hasContent) {
      throw new Error('Model returned incomplete or invalid structured output: empty article body');
    }
  }
}

async function safeAppendToParentStream(chunk: string): Promise<void> {
  if (!chunk || !metadata.current()) return;
  try {
    await aiTextStream.append(chunk, { target: 'parent' });
  } catch {
    // Non-fatal: preview streaming must never abort LLM completion
  }
}

export async function runLlmCompleteSubtask(
  payload: LlmCompleteSubtaskPayload,
  deps: LlmSubtaskDeps = {},
): Promise<LlmCompleteSubtaskOutput> {
  const callChat = deps.callChat ?? callAiGatewayChat;
  const appendStream = deps.appendStream ?? safeAppendToParentStream;

  let bufferedPreview = '';
  const flushPreviewBuffer = async () => {
    if (!bufferedPreview) return;
    const toFlush = bufferedPreview;
    bufferedPreview = '';
    await appendStream(toFlush);
  };

  const result = await callChat({
    model: payload.model,
    messages: payload.messages,
    temperature: payload.temperature,
    maxTokens: payload.maxTokens,
    responseFormat: payload.responseFormat,
    timeoutMs: payload.timeoutMs,
    ...(payload.streamToParent
      ? {
          onChunk: async (chunk: string) => {
            bufferedPreview += chunk;
            if (bufferedPreview.length >= 64) {
              await flushPreviewBuffer();
            }
          },
        }
      : {}),
  });

  if (payload.streamToParent) {
    await flushPreviewBuffer();
  }

  validateLlmCompletionOutput(result.content, payload.responseValidation);

  return result;
}

export async function runLlmGenerateImageSubtask(
  payload: LlmGenerateImageSubtaskPayload,
  deps: LlmSubtaskDeps = {},
): Promise<LlmGenerateImageSubtaskOutput> {
  const callImage = deps.callImage ?? callAiGatewayImage;
  const result = await callImage({
    prompt: payload.prompt,
    size: payload.size,
    model: payload.model,
    timeoutMs: payload.timeoutMs,
  });

  const normalized = await normalizeImageUrlToDataUrl(result.imageUrl, {
    fetchImpl: deps.fetchImage,
  });

  return {
    imageUrl: normalized.dataUrl,
    model: result.model,
  };
}

/**
 * Idempotent Neon AI Gateway text/JSON completion subtask (`AC-DW-01` & `AC-DW-02`).
 * Parent tasks invoke this via `llmCompleteSubtask.triggerAndWait(payload, { idempotencyKey: \`llm:${jobId}:r${round}\` })`
 * so retries after Step 3 failures return the cached output with ZERO duplicate AI Gateway calls.
 */
export const llmCompleteSubtask = task({
  ...LLM_COMPLETE_TASK_CONFIG,
  run: async (payload: LlmCompleteSubtaskPayload): Promise<LlmCompleteSubtaskOutput> => {
    return runLlmCompleteSubtask(payload);
  },
});

/**
 * Idempotent Neon AI Gateway image generation subtask (`AC-DW-01` & `AC-DW-02`).
 * Routed to the dedicated `ai-image` queue so 15-30s image requests never block text/diagram tasks.
 */
export const llmGenerateImageSubtask = task({
  ...LLM_GENERATE_IMAGE_TASK_CONFIG,
  run: async (
    payload: LlmGenerateImageSubtaskPayload,
  ): Promise<LlmGenerateImageSubtaskOutput> => {
    return runLlmGenerateImageSubtask(payload);
  },
});
