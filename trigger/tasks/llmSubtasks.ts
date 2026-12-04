import { metadata, task } from '@trigger.dev/sdk';
import {
  callOpenRouterChat,
  callOpenRouterImage,
  type OpenRouterChatResult,
  type OpenRouterImageResult,
  type OpenRouterMessage,
} from '../lib/openRouterClient';
import { aiImageQueue } from '../queues';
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

export type LlmCompleteSubtaskPayload = {
  jobId: string;
  round: number;
  messages: OpenRouterMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: { type: 'json_object' } | Record<string, unknown>;
  timeoutMs?: number;
  /** When true, streams OpenRouter SSE chunks to the parent run's `aiTextStream`. */
  streamToParent?: boolean;
};

export type LlmCompleteSubtaskOutput = OpenRouterChatResult;

export type LlmGenerateImageSubtaskPayload = {
  jobId: string;
  prompt: string;
  size?: string;
  model?: string;
  timeoutMs?: number;
};

export type LlmGenerateImageSubtaskOutput = OpenRouterImageResult;

export type LlmSubtaskDeps = {
  callChat?: typeof callOpenRouterChat;
  callImage?: typeof callOpenRouterImage;
  appendStream?: (chunk: string) => Promise<void>;
};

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
  const callChat = deps.callChat ?? callOpenRouterChat;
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

  return result;
}

export async function runLlmGenerateImageSubtask(
  payload: LlmGenerateImageSubtaskPayload,
  deps: LlmSubtaskDeps = {},
): Promise<LlmGenerateImageSubtaskOutput> {
  const callImage = deps.callImage ?? callOpenRouterImage;
  return callImage({
    prompt: payload.prompt,
    size: payload.size,
    model: payload.model,
    timeoutMs: payload.timeoutMs,
  });
}

/**
 * Idempotent OpenRouter text/JSON completion subtask (`AC-DW-01` & `AC-DW-02`).
 * Parent tasks invoke this via `llmCompleteSubtask.triggerAndWait(payload, { idempotencyKey: \`llm:${jobId}:r${round}\` })`
 * so retries after Step 3 failures return the cached output with ZERO duplicate OpenRouter calls.
 */
export const llmCompleteSubtask = task({
  ...LLM_COMPLETE_TASK_CONFIG,
  run: async (payload: LlmCompleteSubtaskPayload): Promise<LlmCompleteSubtaskOutput> => {
    return runLlmCompleteSubtask(payload);
  },
});

/**
 * Idempotent OpenRouter image generation subtask (`AC-DW-01` & `AC-DW-02`).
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
