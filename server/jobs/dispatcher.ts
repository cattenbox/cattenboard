import { randomUUID } from 'node:crypto';
import { auth, configure, runs, tasks, wait, type TriggerOptions } from '@trigger.dev/sdk';
import type {
  AiJobExecutionMode,
  AiJobQueueName,
  AiJobTaskType,
  DraftWaitpointDecision,
  TriggerAiQueueName,
} from '../../shared/aiJobs';
import { logger } from '../logger';

export type { DraftWaitpointDecision };

export type EnqueueAiJobInput<TPayload = Record<string, unknown>> = {
  jobId: string;
  taskType: AiJobTaskType;
  idempotencyKey: string;
  ownerId: string;
  isPremium: boolean;
  payload: TPayload;
};

export type EnqueueAiJobResult = {
  mode: AiJobExecutionMode;
  runId: string | null;
  queueName: AiJobQueueName;
  publicAccessToken: string | null;
};

export type RunStatusSnapshot = {
  status: string;
  isTerminal: boolean;
  error?: string;
};

export interface JobDispatcher {
  readonly mode: AiJobExecutionMode;
  enqueueJob<TPayload>(input: EnqueueAiJobInput<TPayload>): Promise<EnqueueAiJobResult>;
  createReadToken(runId: string, ttl?: string): Promise<string | null>;
  resumeWaitpoint(tokenId: string, payload: DraftWaitpointDecision): Promise<void>;
  cancelRun(runId: string): Promise<void>;
  getRunStatus(runId: string): Promise<RunStatusSnapshot | null>;
}

/**
 * Maps a task type and caller billing tier to its Trigger.dev queue.
 * - Image generation always routes to the dedicated `ai-image` queue (priority differentiates tiers).
 * - Text/diagram tasks isolate Premium (`ai-premium`) from Free (`ai-free`) so Free bursts never starve Premium.
 */
export function resolveQueueName(
  taskType: AiJobTaskType,
  isPremium: boolean,
): TriggerAiQueueName {
  if (taskType === 'asset-generate-image') {
    return 'ai-image';
  }
  return isPremium ? 'ai-premium' : 'ai-free';
}

export const TRIGGER_TERMINAL_RUN_STATUSES = new Set([
  'COMPLETED',
  'CANCELED',
  'FAILED',
  'CRASHED',
  'SYSTEM_FAILURE',
  'EXPIRED',
  'TIMED_OUT',
]);

export function isTriggerTerminalStatus(status: string): boolean {
  return TRIGGER_TERMINAL_RUN_STATUSES.has(status.toUpperCase());
}

export type TriggerSdkClient = {
  trigger: (
    taskId: string,
    payload: unknown,
    options?: TriggerOptions,
  ) => Promise<{ id: string }>;
  createPublicToken: (options: {
    scopes: { read: { runs: string[] } };
    expirationTime: string;
  }) => Promise<string>;
  completeToken: (tokenId: string, decision: DraftWaitpointDecision) => Promise<unknown>;
  cancelRun: (runId: string) => Promise<unknown>;
  retrieveRun: (
    runId: string,
  ) => Promise<{ status: string; error?: { message?: string } | string | null } | null>;
};

const defaultTriggerSdkClient: TriggerSdkClient = {
  trigger: (taskId, payload, options) => tasks.trigger(taskId, payload, options),
  createPublicToken: (options) => auth.createPublicToken(options),
  completeToken: (tokenId, decision) => wait.completeToken(tokenId, decision),
  cancelRun: (runId) => runs.cancel(runId),
  retrieveRun: (runId) => runs.retrieve(runId),
};

export type TriggerJobDispatcherOptions = {
  sdk?: TriggerSdkClient;
  defaultTokenTtl?: string;
  secretKey?: string;
  apiUrl?: string;
};

export class TriggerJobDispatcher implements JobDispatcher {
  readonly mode = 'trigger' as const;
  private readonly sdk: TriggerSdkClient;
  private readonly defaultTokenTtl: string;

  constructor(options: TriggerJobDispatcherOptions = {}) {
    this.sdk = options.sdk ?? defaultTriggerSdkClient;
    this.defaultTokenTtl = options.defaultTokenTtl ?? '15m';

    if (!options.sdk) {
      const accessToken = options.secretKey?.trim() || process.env.TRIGGER_SECRET_KEY?.trim();
      const baseURL = options.apiUrl?.trim() || process.env.TRIGGER_API_URL?.trim();
      if (accessToken || baseURL) {
        configure({
          ...(accessToken ? { accessToken } : {}),
          ...(baseURL ? { baseURL } : {}),
        });
      }
    }
  }

  async enqueueJob<TPayload>(input: EnqueueAiJobInput<TPayload>): Promise<EnqueueAiJobResult> {
    const queueName = resolveQueueName(input.taskType, input.isPremium);
    // Use globally unique `job:<jobId>` idempotency key so different tenants/actors can never collide
    // in Trigger.dev Cloud, while still making retries for the same reserved job idempotent.
    // Free-tier per-owner active concurrency (<= 2) is enforced atomically in Postgres `reserveAndChargeAiJob`,
    // so `ai-free` uses a global 4-slot queue cap without per-owner `concurrencyKey` sub-queues.
    const triggerOptions: TriggerOptions = {
      idempotencyKey: `job:${input.jobId}`,
      queue: queueName,
      priority: input.isPremium ? 300 : 0,
      tags: [`owner:${input.ownerId}`, `job:${input.jobId}`, `task:${input.taskType}`],
    };

    const handle = await this.sdk.trigger(input.taskType, input.payload, triggerOptions);
    let publicAccessToken: string | null = null;
    try {
      publicAccessToken = await this.createReadToken(handle.id, this.defaultTokenTtl);
    } catch (err) {
      logger.warn(
        { err, jobId: input.jobId, runId: handle.id, taskType: input.taskType },
        'Failed to mint single-run public access token after Trigger dispatch; proceeding with null token',
      );
    }

    return {
      mode: 'trigger',
      runId: handle.id,
      queueName,
      publicAccessToken,
    };
  }

  async createReadToken(runId: string, ttl = this.defaultTokenTtl): Promise<string | null> {
    const trimmedRunId = runId.trim();
    if (!trimmedRunId) return null;
    // Strictly single-run read scope (`AC-DW-06`) — never grant wildcard or multi-run access.
    return this.sdk.createPublicToken({
      scopes: {
        read: {
          runs: [trimmedRunId],
        },
      },
      expirationTime: ttl,
    });
  }

  async resumeWaitpoint(tokenId: string, payload: DraftWaitpointDecision): Promise<void> {
    await this.sdk.completeToken(tokenId, payload);
  }

  async cancelRun(runId: string): Promise<void> {
    await this.sdk.cancelRun(runId);
  }

  async getRunStatus(runId: string): Promise<RunStatusSnapshot | null> {
    const run = await this.sdk.retrieveRun(runId);
    if (!run) return null;

    const status = typeof run.status === 'string' ? run.status : 'UNKNOWN';
    let errorMessage: string | undefined;
    if (typeof run.error === 'string' && run.error.trim()) {
      errorMessage = run.error;
    } else if (
      run.error &&
      typeof run.error === 'object' &&
      typeof run.error.message === 'string' &&
      run.error.message.trim()
    ) {
      errorMessage = run.error.message;
    }

    return {
      status,
      isTerminal: isTriggerTerminalStatus(status),
      ...(errorMessage ? { error: errorMessage } : {}),
    };
  }
}

// ── Local Async Fallback Dispatcher (`AC-DW-09`) ──

export type LocalWaitpointResult =
  | { ok: true; output: DraftWaitpointDecision }
  | { ok: false; timedOut?: boolean; canceled?: boolean; error: Error };

export type LocalWaitpointHandle = {
  tokenId: string;
  waitForDecision: () => Promise<LocalWaitpointResult>;
};

export type LocalJobExecutionContext = {
  jobId: string;
  runId: string;
  taskType: AiJobTaskType;
  ownerId: string;
  isPremium: boolean;
  signal: AbortSignal;
  isCanceled: () => boolean;
  createWaitpointToken: (options?: { timeoutMs?: number }) => LocalWaitpointHandle;
};

export type LocalJobHandler<TPayload = any> = (
  payload: TPayload,
  context: LocalJobExecutionContext,
) => Promise<unknown>;

type PendingLocalWaitpoint = {
  tokenId: string;
  runId?: string;
  resolve: (result: LocalWaitpointResult) => void;
  timer?: ReturnType<typeof setTimeout>;
};

type LocalRunRecord = {
  runId: string;
  jobId: string;
  taskType: AiJobTaskType;
  status: 'QUEUED' | 'EXECUTING' | 'WAITING' | 'COMPLETED' | 'FAILED' | 'CANCELED';
  error?: string;
  abortController: AbortController;
  waitpointTokenIds: Set<string>;
  done: Promise<void>;
};

const globalLocalJobHandlers = new Map<AiJobTaskType, LocalJobHandler>();

/**
 * Registers a local in-process handler for a Durable AI task type when running
 * without `TRIGGER_SECRET_KEY` (`AC-DW-09`).
 */
export function registerLocalJobHandler<TPayload = Record<string, unknown>>(
  taskType: AiJobTaskType,
  handler: LocalJobHandler<TPayload>,
): void {
  globalLocalJobHandlers.set(taskType, handler as LocalJobHandler);
}

export function unregisterLocalJobHandler(taskType: AiJobTaskType): void {
  globalLocalJobHandlers.delete(taskType);
}

export function clearLocalJobHandlers(): void {
  globalLocalJobHandlers.clear();
}

export const DEFAULT_LOCAL_MAX_TRACKED_RUNS = 500;

export class LocalAsyncJobDispatcher implements JobDispatcher {
  readonly mode = 'local_async' as const;
  private readonly instanceHandlers = new Map<AiJobTaskType, LocalJobHandler>();
  private readonly runsById = new Map<string, LocalRunRecord>();
  private readonly pendingWaitpoints = new Map<string, PendingLocalWaitpoint>();
  private readonly canceledRuns = new Set<string>();
  private readonly useGlobalRegistry: boolean;
  private readonly maxTrackedRuns: number;

  constructor(options: { useGlobalRegistry?: boolean; maxTrackedRuns?: number } = {}) {
    this.useGlobalRegistry = options.useGlobalRegistry ?? true;
    this.maxTrackedRuns = Math.max(10, Math.floor(options.maxTrackedRuns ?? DEFAULT_LOCAL_MAX_TRACKED_RUNS));
  }

  private isRunCanceled(runId?: string): boolean {
    if (!runId) return false;
    if (this.canceledRuns.has(runId)) return true;
    const run = this.runsById.get(runId);
    return Boolean(run && (run.abortController.signal.aborted || run.status === 'CANCELED'));
  }

  private pruneSettledRuns(): void {
    if (this.runsById.size <= this.maxTrackedRuns) return;
    for (const [id, rec] of this.runsById) {
      if (this.runsById.size <= this.maxTrackedRuns) break;
      if (rec.status === 'COMPLETED' || rec.status === 'FAILED' || rec.status === 'CANCELED') {
        this.runsById.delete(id);
        this.canceledRuns.delete(id);
      }
    }
  }

  /** Test helper: inspect number of currently tracked runs in memory. */
  getTrackedRunCount(): number {
    return this.runsById.size;
  }

  registerHandler<TPayload = Record<string, unknown>>(
    taskType: AiJobTaskType,
    handler: LocalJobHandler<TPayload>,
  ): void {
    this.instanceHandlers.set(taskType, handler as LocalJobHandler);
  }

  unregisterHandler(taskType: AiJobTaskType): void {
    this.instanceHandlers.delete(taskType);
  }

  hasHandler(taskType: AiJobTaskType): boolean {
    return this.resolveHandler(taskType) !== undefined;
  }

  private resolveHandler(taskType: AiJobTaskType): LocalJobHandler | undefined {
    const local = this.instanceHandlers.get(taskType);
    if (local) return local;
    if (this.useGlobalRegistry) {
      return globalLocalJobHandlers.get(taskType);
    }
    return undefined;
  }

  /**
   * Creates an in-memory Waitpoint token that suspends until `resumeWaitpoint`,
   * `cancelRun`, or an optional timeout fires.
   */
  createLocalWaitpointToken(
    runId?: string,
    options: { timeoutMs?: number } = {},
  ): LocalWaitpointHandle {
    const tokenId = `wpt_local_${randomUUID().replace(/-/g, '')}`;
    const run = runId ? this.runsById.get(runId) : undefined;

    if (this.isRunCanceled(runId)) {
      const canceledResult: LocalWaitpointResult = {
        ok: false,
        canceled: true,
        error: new Error(`Run "${runId ?? 'unknown'}" canceled`),
      };
      return {
        tokenId,
        waitForDecision: () => Promise.resolve(canceledResult),
      };
    }

    let settled = false;
    let resolvePromise!: (result: LocalWaitpointResult) => void;
    const waitPromise = new Promise<LocalWaitpointResult>((resolve) => {
      resolvePromise = resolve;
    });

    const settle = (result: LocalWaitpointResult) => {
      if (settled) return;
      settled = true;
      const entry = this.pendingWaitpoints.get(tokenId);
      if (entry?.timer) {
        clearTimeout(entry.timer);
      }
      this.pendingWaitpoints.delete(tokenId);
      if (run) {
        run.waitpointTokenIds.delete(tokenId);
      }
      resolvePromise(result);
    };

    const entry: PendingLocalWaitpoint = {
      tokenId,
      runId,
      resolve: settle,
    };

    if (typeof options.timeoutMs === 'number' && options.timeoutMs > 0) {
      entry.timer = setTimeout(() => {
        settle({
          ok: false,
          timedOut: true,
          error: new Error(`Local waitpoint token "${tokenId}" timed out`),
        });
      }, options.timeoutMs);
      if (typeof entry.timer.unref === 'function') {
        entry.timer.unref();
      }
    }

    this.pendingWaitpoints.set(tokenId, entry);
    if (run) {
      run.waitpointTokenIds.add(tokenId);
    }

    return {
      tokenId,
      waitForDecision: () => {
        if (this.isRunCanceled(runId)) {
          settle({
            ok: false,
            canceled: true,
            error: new Error(`Run "${runId ?? 'unknown'}" canceled`),
          });
          return waitPromise;
        }
        if (run && !run.abortController.signal.aborted && run.status === 'EXECUTING') {
          run.status = 'WAITING';
        }
        return waitPromise;
      },
    };
  }

  async enqueueJob<TPayload>(input: EnqueueAiJobInput<TPayload>): Promise<EnqueueAiJobResult> {
    const baseRunId = `local_run_${input.jobId}`;
    const runId = this.runsById.has(baseRunId)
      ? `${baseRunId}_${randomUUID().slice(0, 8)}`
      : baseRunId;

    const abortController = new AbortController();
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const record: LocalRunRecord = {
      runId,
      jobId: input.jobId,
      taskType: input.taskType,
      status: 'QUEUED',
      abortController,
      waitpointTokenIds: new Set(),
      done,
    };
    this.runsById.set(runId, record);
    this.pruneSettledRuns();

    const scheduleExecution = () => {
      void (async () => {
        try {
          if (this.isRunCanceled(runId)) {
            record.status = 'CANCELED';
            return;
          }

          const handler = this.resolveHandler(input.taskType);
          if (!handler) {
            record.status = 'FAILED';
            record.error = `No local job handler registered for task "${input.taskType}"`;
            return;
          }

          record.status = 'EXECUTING';
          const ctx: LocalJobExecutionContext = {
            jobId: input.jobId,
            runId,
            taskType: input.taskType,
            ownerId: input.ownerId,
            isPremium: input.isPremium,
            signal: record.abortController.signal,
            isCanceled: () =>
              record.abortController.signal.aborted || record.status === 'CANCELED',
            createWaitpointToken: (options) => this.createLocalWaitpointToken(runId, options),
          };

          await handler(input.payload, ctx);

          if (record.abortController.signal.aborted || record.status === 'CANCELED') {
            record.status = 'CANCELED';
          } else {
            record.status = 'COMPLETED';
          }
        } catch (err) {
          if (record.abortController.signal.aborted || record.status === 'CANCELED') {
            record.status = 'CANCELED';
          } else {
            record.status = 'FAILED';
            record.error = err instanceof Error ? err.message : String(err);
          }
        } finally {
          // Ensure no leaked waitpoints remain after the run terminates.
          for (const tokenId of Array.from(record.waitpointTokenIds)) {
            const pending = this.pendingWaitpoints.get(tokenId);
            pending?.resolve({
              ok: false,
              canceled: true,
              error: new Error(`Run "${runId}" ended before waitpoint "${tokenId}" completed`),
            });
          }
          resolveDone();
          this.pruneSettledRuns();
        }
      })();
    };

    queueMicrotask(scheduleExecution);

    return {
      mode: 'local_async',
      runId,
      queueName: 'local',
      publicAccessToken: null,
    };
  }

  async createReadToken(_runId: string, _ttl?: string): Promise<string | null> {
    return null;
  }

  async resumeWaitpoint(tokenId: string, payload: DraftWaitpointDecision): Promise<void> {
    const entry = this.pendingWaitpoints.get(tokenId);
    if (!entry) {
      throw new Error(`Unknown or already completed local waitpoint token: ${tokenId}`);
    }
    if (entry.runId) {
      const run = this.runsById.get(entry.runId);
      if (run && !run.abortController.signal.aborted && run.status === 'WAITING') {
        run.status = 'EXECUTING';
      }
    }
    entry.resolve({ ok: true, output: payload });
  }

  async cancelRun(runId: string): Promise<void> {
    this.canceledRuns.add(runId);
    if (this.canceledRuns.size > this.maxTrackedRuns * 2) {
      const oldest = this.canceledRuns.values().next().value;
      if (oldest !== undefined) {
        this.canceledRuns.delete(oldest);
      }
    }

    const record = this.runsById.get(runId);
    if (!record) return;
    if (record.status === 'COMPLETED' || record.status === 'FAILED' || record.status === 'CANCELED') {
      return;
    }

    record.status = 'CANCELED';
    record.abortController.abort(new Error(`Run "${runId}" canceled`));

    for (const tokenId of Array.from(record.waitpointTokenIds)) {
      const entry = this.pendingWaitpoints.get(tokenId);
      entry?.resolve({
        ok: false,
        canceled: true,
        error: new Error(`Run "${runId}" canceled`),
      });
    }
  }

  async getRunStatus(runId: string): Promise<RunStatusSnapshot | null> {
    const record = this.runsById.get(runId);
    if (!record) return null;
    return {
      status: record.status,
      isTerminal: isTriggerTerminalStatus(record.status),
      ...(record.error ? { error: record.error } : {}),
    };
  }

  /** Test & orchestration helper: awaits completion of a local async run. */
  async waitForRun(runId: string): Promise<RunStatusSnapshot | null> {
    const record = this.runsById.get(runId);
    if (!record) return null;
    await record.done;
    return this.getRunStatus(runId);
  }
}

export function createDefaultJobDispatcher(
  env: Record<string, string | undefined> = process.env,
): JobDispatcher {
  const secretKey = env.TRIGGER_SECRET_KEY?.trim();
  if (secretKey) {
    return new TriggerJobDispatcher({
      secretKey,
      apiUrl: env.TRIGGER_API_URL?.trim(),
    });
  }
  return new LocalAsyncJobDispatcher();
}
