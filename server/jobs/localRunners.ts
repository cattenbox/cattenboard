import { randomBytes } from 'node:crypto';
import { AbortTaskRunError } from '@trigger.dev/sdk';
import type { Hono } from 'hono';
import { signInternalRequest } from './internalAuth';
import {
  AI_JOB_TASK_TYPES,
  type AiJobMetadataProgress,
  type AiJobTaskType,
  type ArticleGenerateDocumentJobPayload,
  type ArticleSelectionToDiagramJobPayload,
  type AssetGenerateImageJobPayload,
  type BoardAiClusterJobPayload,
  type BoardAiGenerateJobPayload,
  type BoardAiSynthesizeArticleJobPayload,
  type InternalJobCommitRequest,
  type InternalJobCommitResponse,
  type InternalJobContextResponse,
  type InternalJobFailRequest,
  type InternalJobFailResponse,
} from '../../shared/aiJobs';
import {
  callOpenRouterChat,
  callOpenRouterImage,
  OpenRouterRetryableError,
  type OpenRouterChatResult,
  type OpenRouterImageResult,
} from '../../trigger/lib/openRouterClient';
import {
  classifyTaskError,
  executeArticleGenerateDocumentWorkflow,
  executeArticleSelectionToDiagramWorkflow,
  executeAssetGenerateImageWorkflow,
  executeBoardAiClusterWorkflow,
  executeBoardAiGenerateWorkflow,
  executeBoardAiSynthesizeArticleWorkflow,
  type WaitpointHandle,
  type WorkflowExecutionResult,
  type WorkflowRuntime,
} from '../../trigger/lib/workflowCore';
import type {
  LocalAsyncJobDispatcher,
  LocalJobExecutionContext,
  LocalJobHandler,
} from './dispatcher';

const DEFAULT_MAX_PARENT_ATTEMPTS = 3;
const DEFAULT_MAX_SUBTASK_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 1500;
const MAX_RETRY_DELAY_MS = 30_000;

export type LocalRunnerInternalApi = {
  fetchJobContext: (jobId: string) => Promise<InternalJobContextResponse>;
  commitJobResult: (
    jobId: string,
    body: InternalJobCommitRequest,
  ) => Promise<InternalJobCommitResponse>;
  reportJobFailure: (
    jobId: string,
    body: InternalJobFailRequest,
  ) => Promise<InternalJobFailResponse>;
  updateJobProgress?: (
    jobId: string,
    progress: AiJobMetadataProgress,
    stepArtifactsPatch?: Record<string, unknown>,
  ) => Promise<void>;
};

export type LocalRunnersDeps = {
  dispatcher: LocalAsyncJobDispatcher;
  api: LocalRunnerInternalApi;
  callOpenRouterChat?: typeof callOpenRouterChat;
  callOpenRouterImage?: typeof callOpenRouterImage;
  uploadPresignedAsset?: WorkflowRuntime['uploadPresignedAsset'];
  onPreviewText?: (jobId: string, chunk: string) => void | Promise<void>;
  /** Maximum attempts for parent workflow retries on transient Step 2/3 failures (default: 3). */
  maxParentAttempts?: number;
  /** Maximum attempts for OpenRouter LLM/image subtask retries on 429/5xx (default: 3). */
  maxSubtaskAttempts?: number;
  /** Base exponential backoff delay in ms (default: 1500; tests may pass 0 or 1). */
  retryBaseDelayMs?: number;
  /** Optional local Waitpoint timeout in ms (omit for indefinite local wait until resume/cancel). */
  waitpointTimeoutMs?: number;
  /** Optional external checkpoint store keyed by subtask idempotencyKey (`llm:${jobId}:r${round}`). */
  checkpointStore?: Map<string, unknown>;
};

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortTaskRunError('Local job canceled during retry backoff'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortTaskRunError('Local job canceled during retry backoff'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function computeBackoffMs(
  attempt: number,
  baseDelayMs: number,
  error?: unknown,
): number {
  if (baseDelayMs <= 0) return 0;
  const expDelay = Math.min(MAX_RETRY_DELAY_MS, baseDelayMs * 2 ** (attempt - 1));
  if (
    error instanceof OpenRouterRetryableError &&
    typeof error.retryAfterMs === 'number' &&
    error.retryAfterMs > 0
  ) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(expDelay, error.retryAfterMs));
  }
  return expDelay;
}

function readPersistedCheckpoint<T>(
  stepArtifacts: Record<string, unknown> | null | undefined,
  key: string,
): T | undefined {
  if (!stepArtifacts || typeof stepArtifacts !== 'object') return undefined;
  const candidate = stepArtifacts[`checkpoint:${key}`];
  if (candidate && typeof candidate === 'object') {
    return candidate as T;
  }
  return undefined;
}

async function runWorkflowByTaskType(
  taskType: AiJobTaskType,
  payload: unknown,
  runtime: WorkflowRuntime,
): Promise<WorkflowExecutionResult> {
  switch (taskType) {
    case 'board-ai-generate':
      return executeBoardAiGenerateWorkflow(payload as BoardAiGenerateJobPayload, runtime);
    case 'board-ai-cluster':
      return executeBoardAiClusterWorkflow(payload as BoardAiClusterJobPayload, runtime);
    case 'board-ai-synthesize-article':
      return executeBoardAiSynthesizeArticleWorkflow(
        payload as BoardAiSynthesizeArticleJobPayload,
        runtime,
      );
    case 'article-selection-to-diagram':
      return executeArticleSelectionToDiagramWorkflow(
        payload as ArticleSelectionToDiagramJobPayload,
        runtime,
      );
    case 'article-generate-document':
      return executeArticleGenerateDocumentWorkflow(
        payload as ArticleGenerateDocumentJobPayload,
        runtime,
      );
    case 'asset-generate-image':
      return executeAssetGenerateImageWorkflow(payload as AssetGenerateImageJobPayload, runtime);
  }
}

/**
 * Builds a `LocalJobHandler` for a single Durable AI task type with:
 * - Step 1 checkpoint caching keyed by `llm:${jobId}:r${round}` / `img:${jobId}` (`AC-DW-01`)
 * - 429/5xx exponential backoff retries & non-retryable 4xx abort semantics (`AC-DW-02`)
 * - Local in-memory Waitpoint suspension and multi-round human revision loops (`AC-DW-05`)
 * - Automatic failure callback for atomic credit refund (`AC-DW-03`)
 */
export function createLocalJobHandler(
  taskType: AiJobTaskType,
  deps: Omit<LocalRunnersDeps, 'dispatcher'>,
): LocalJobHandler {
  const chatFn = deps.callOpenRouterChat ?? callOpenRouterChat;
  const imageFn = deps.callOpenRouterImage ?? callOpenRouterImage;
  const maxParentAttempts = Math.max(1, deps.maxParentAttempts ?? DEFAULT_MAX_PARENT_ATTEMPTS);
  const maxSubtaskAttempts = Math.max(1, deps.maxSubtaskAttempts ?? DEFAULT_MAX_SUBTASK_ATTEMPTS);
  const retryBaseDelayMs = Math.max(0, deps.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS);

  return async (payload: unknown, localCtx: LocalJobExecutionContext) => {
    // Per-run checkpoint cache (or caller-supplied store) guarantees Step 1 outputs are reused
    // across Step 3 retries without re-invoking OpenRouter (`AC-DW-01`).
    const checkpoints = deps.checkpointStore ?? new Map<string, unknown>();
    const waitpointsByKey = new Map<string, WaitpointHandle>();
    let cachedContextArtifacts: Record<string, unknown> | null = null;
    let lastProgress: AiJobMetadataProgress | null = null;

    const persistCheckpointArtifact = async (
      jobId: string,
      key: string,
      value: unknown,
    ): Promise<void> => {
      checkpoints.set(key, value);
      if (!deps.api.updateJobProgress || !lastProgress) return;
      try {
        await deps.api.updateJobProgress(jobId, lastProgress, {
          [`checkpoint:${key}`]: value,
        });
      } catch {
        // Non-fatal: in-memory checkpoint remains authoritative for current run retries
      }
    };

    const runtime: WorkflowRuntime = {
      fetchJobContext: async (jobId: string) => {
        const ctx = await deps.api.fetchJobContext(jobId);
        cachedContextArtifacts = ctx.stepArtifacts ?? null;
        return ctx;
      },
      commitJobResult: (jobId, body) => deps.api.commitJobResult(jobId, body),
      reportJobFailure: (jobId, body) => deps.api.reportJobFailure(jobId, body),
      updateProgress: async (progress) => {
        lastProgress = progress;
        if (deps.api.updateJobProgress) {
          await deps.api.updateJobProgress(progress.jobId, progress);
        }
      },
      appendPreviewText: async (text) => {
        if (deps.onPreviewText && text) {
          await deps.onPreviewText(localCtx.jobId, text);
        }
      },
      uploadPresignedAsset: deps.uploadPresignedAsset,
      isCanceled: () => localCtx.isCanceled(),
      callLlmComplete: async (params) => {
        const cached =
          (checkpoints.get(params.idempotencyKey) as OpenRouterChatResult | undefined) ??
          readPersistedCheckpoint<OpenRouterChatResult>(
            cachedContextArtifacts,
            params.idempotencyKey,
          );
        if (cached) {
          checkpoints.set(params.idempotencyKey, cached);
          return cached;
        }

        let lastError: unknown;
        for (let attempt = 1; attempt <= maxSubtaskAttempts; attempt += 1) {
          if (localCtx.isCanceled()) {
            throw new AbortTaskRunError('Local job canceled before LLM call');
          }
          try {
            const result = await chatFn({
              model: params.model,
              messages: params.messages,
              temperature: params.temperature,
              maxTokens: params.maxTokens,
              responseFormat: params.responseFormat,
              timeoutMs: params.timeoutMs,
              ...(params.streamPreview && deps.onPreviewText
                ? {
                    onChunk: async (chunk: string) => {
                      await deps.onPreviewText?.(params.jobId, chunk);
                    },
                  }
                : {}),
            });
            await persistCheckpointArtifact(params.jobId, params.idempotencyKey, result);
            return result;
          } catch (err) {
            if (err instanceof AbortTaskRunError) {
              throw err;
            }
            lastError = err;
            if (attempt < maxSubtaskAttempts) {
              await sleepWithAbort(
                computeBackoffMs(attempt, retryBaseDelayMs, err),
                localCtx.signal,
              );
              continue;
            }
          }
        }

        // Subtask exhausted its retries — abort parent loop so we do not multiply retries 3x3.
        throw new AbortTaskRunError(
          lastError instanceof Error ? lastError.message : String(lastError),
        );
      },
      callLlmGenerateImage: async (params) => {
        const cached =
          (checkpoints.get(params.idempotencyKey) as OpenRouterImageResult | undefined) ??
          readPersistedCheckpoint<OpenRouterImageResult>(
            cachedContextArtifacts,
            params.idempotencyKey,
          );
        if (cached) {
          checkpoints.set(params.idempotencyKey, cached);
          return cached;
        }

        let lastError: unknown;
        for (let attempt = 1; attempt <= maxSubtaskAttempts; attempt += 1) {
          if (localCtx.isCanceled()) {
            throw new AbortTaskRunError('Local job canceled before image generation');
          }
          try {
            const result = await imageFn({
              prompt: params.prompt,
              size: params.size,
              model: params.model,
              timeoutMs: params.timeoutMs,
            });
            await persistCheckpointArtifact(params.jobId, params.idempotencyKey, result);
            return result;
          } catch (err) {
            if (err instanceof AbortTaskRunError) {
              throw err;
            }
            lastError = err;
            if (attempt < maxSubtaskAttempts) {
              await sleepWithAbort(
                computeBackoffMs(attempt, retryBaseDelayMs, err),
                localCtx.signal,
              );
              continue;
            }
          }
        }

        throw new AbortTaskRunError(
          lastError instanceof Error ? lastError.message : String(lastError),
        );
      },
      createWaitpointToken: async (options) => {
        const existing = waitpointsByKey.get(options.idempotencyKey);
        if (existing) return existing;

        const localWp = localCtx.createWaitpointToken(
          deps.waitpointTimeoutMs ? { timeoutMs: deps.waitpointTimeoutMs } : undefined,
        );
        const handle: WaitpointHandle = {
          tokenId: localWp.tokenId,
          waitForDecision: () => localWp.waitForDecision(),
          completeIfUnused: async () => {
            waitpointsByKey.delete(options.idempotencyKey);
          },
        };
        waitpointsByKey.set(options.idempotencyKey, handle);
        return handle;
      },
    };

    let lastParentError: unknown;
    for (let parentAttempt = 1; parentAttempt <= maxParentAttempts; parentAttempt += 1) {
      if (localCtx.isCanceled()) {
        return {
          jobId: localCtx.jobId,
          taskType,
          status: 'canceled',
        };
      }

      try {
        return await runWorkflowByTaskType(taskType, payload, runtime);
      } catch (err) {
        if (localCtx.isCanceled()) {
          return {
            jobId: localCtx.jobId,
            taskType,
            status: 'canceled',
          };
        }
        lastParentError = err;
        if (err instanceof AbortTaskRunError || parentAttempt >= maxParentAttempts) {
          break;
        }
        await sleepWithAbort(
          computeBackoffMs(parentAttempt, retryBaseDelayMs, err),
          localCtx.signal,
        );
      }
    }

    if (!localCtx.isCanceled()) {
      const { errorCode, errorMessage } = classifyTaskError(lastParentError);
      try {
        await deps.api.reportJobFailure(localCtx.jobId, {
          errorCode,
          errorMessage,
          targetStatus: 'refunded',
          stepCode: 'failed',
        });
      } catch {
        // Best-effort refund callback in local mode
      }
    }

    throw lastParentError;
  };
}

/**
 * Registers all 6 Durable AI task handlers on a `LocalAsyncJobDispatcher` so
 * local dev, unit tests, and Playwright E2E run identically without `TRIGGER_SECRET_KEY` (`AC-DW-09`).
 */
export function registerAllLocalJobRunners(deps: LocalRunnersDeps): void {
  const { dispatcher, ...handlerDeps } = deps;
  for (const taskType of AI_JOB_TASK_TYPES) {
    dispatcher.registerHandler(taskType, createLocalJobHandler(taskType, handlerDeps));
  }
}

export type LocalInternalApiFromRoutesOptions = {
  /** Shared HMAC secret accepted by the target `internalAiJobsRoutes` router. */
  secret: string;
  /** Optional mount prefix on the router (e.g. `""` for a standalone internal router, `"/api"` for the main Hono app). */
  pathPrefix?: string;
};

/**
 * Adapts a Hono router mounting `createInternalAiJobsRoutes` into a `LocalRunnerInternalApi`
 * backed by real in-process HMAC-signed requests (`context`, `progress`, `commit`, `fail`).
 */
export function createLocalInternalApiFromRoutes(
  router: Pick<Hono, 'fetch'>,
  options: LocalInternalApiFromRoutesOptions,
): LocalRunnerInternalApi {
  const prefix = (options.pathPrefix ?? '').replace(/\/+$/, '');
  const secret = options.secret;

  async function invoke<TResponse>(
    method: 'GET' | 'POST',
    relativePath: string,
    body?: unknown,
    opts: { ignoreConflict?: boolean } = {},
  ): Promise<TResponse> {
    const pathWithQuery = `${prefix}${relativePath}`;
    const rawBody = method === 'GET' ? '' : JSON.stringify(body ?? {});
    const signed = signInternalRequest({
      secret,
      method,
      pathWithQuery,
      rawBody,
    });

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...signed.headers,
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    };

    const response = await router.fetch(
      new Request(`http://local-ai-worker.internal${pathWithQuery}`, {
        method,
        headers,
        ...(method === 'POST' ? { body: rawBody } : {}),
      }),
    );

    const text = await response.text().catch(() => '');
    let parsed: Record<string, unknown> | null = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }

    if (response.ok) {
      return (parsed ?? {}) as TResponse;
    }

    if (response.status === 409) {
      if (opts.ignoreConflict) {
        return (parsed ?? { ok: false }) as TResponse;
      }
      if (parsed?.canceled === true) {
        throw new AbortTaskRunError(
          `Local internal API ${method} ${pathWithQuery} aborted: job canceled`,
        );
      }
    }

    const detail =
      (typeof parsed?.error === 'string' && parsed.error.trim()) ||
      text.slice(0, 200) ||
      `HTTP ${response.status}`;

    if (
      response.status === 400 ||
      response.status === 401 ||
      response.status === 403 ||
      response.status === 404
    ) {
      throw new AbortTaskRunError(
        `Local internal API ${method} ${pathWithQuery} failed (${response.status}): ${detail}`,
      );
    }

    throw new Error(
      `Local internal API ${method} ${pathWithQuery} failed (${response.status}): ${detail}`,
    );
  }

  return {
    fetchJobContext(jobId: string) {
      return invoke<InternalJobContextResponse>(
        'GET',
        `/internal/ai-jobs/${encodeURIComponent(jobId)}/context`,
      );
    },
    commitJobResult(jobId: string, body: InternalJobCommitRequest) {
      return invoke<InternalJobCommitResponse>(
        'POST',
        `/internal/ai-jobs/${encodeURIComponent(jobId)}/commit`,
        body,
      );
    },
    reportJobFailure(jobId: string, body: InternalJobFailRequest) {
      return invoke<InternalJobFailResponse>(
        'POST',
        `/internal/ai-jobs/${encodeURIComponent(jobId)}/fail`,
        body,
      );
    },
    async updateJobProgress(
      jobId: string,
      progress: AiJobMetadataProgress,
      stepArtifactsPatch?: Record<string, unknown>,
    ) {
      await invoke<Record<string, unknown>>(
        'POST',
        `/internal/ai-jobs/${encodeURIComponent(jobId)}/progress`,
        {
          status: progress.status,
          currentStep: progress.step,
          totalSteps: progress.totalSteps,
          stepLabel: progress.stepCode,
          ...(stepArtifactsPatch ? { stepArtifactsPatch } : {}),
        },
        { ignoreConflict: true },
      );
    },
  };
}

/**
 * Generates an ephemeral high-entropy 32-byte hex secret for in-process local fallback calls
 * when `TRIGGER_INTERNAL_WEBHOOK_SECRET` is not configured in local dev / tests.
 */
export function createEphemeralLocalInternalSecret(): string {
  return `local_hmac_${randomBytes(24).toString('hex')}`;
}
