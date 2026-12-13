import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { isStaleAiJobUpdate, type AiJobPublicSummary } from '../shared/aiJobs';
import { FREE_AI_GENERATION_LIMIT } from './billing';
import { db } from './db/client';
import { withRlsContext, withSystemRlsContext, type DbRlsContext } from './db/rls';
import { aiJobs, userBilling } from './db/schema';

export const AI_JOB_TASK_TYPES = [
  'board-ai-generate',
  'board-ai-cluster',
  'board-ai-synthesize-article',
  'article-selection-to-diagram',
  'article-generate-document',
  'asset-generate-image',
] as const;
export type AiJobTaskType = (typeof AI_JOB_TASK_TYPES)[number];

export const AI_JOB_STATUSES = [
  'queued',
  'running',
  'waiting_review',
  'completed',
  'failed',
  'refunded',
  'canceled',
] as const;
export type AiJobStatus = (typeof AI_JOB_STATUSES)[number];

export const ACTIVE_AI_JOB_STATUSES: readonly AiJobStatus[] = [
  'queued',
  'running',
  'waiting_review',
];

/** Statuses that occupy active compute/concurrency slots (excludes Waitpoint sleep). */
export const IN_FLIGHT_AI_JOB_STATUSES: readonly AiJobStatus[] = [
  'queued',
  'running',
];

export const TERMINAL_AI_JOB_STATUSES: readonly AiJobStatus[] = [
  'completed',
  'failed',
  'refunded',
  'canceled',
];

export const AI_JOB_EXECUTION_MODES = ['trigger', 'local_async'] as const;
export type AiJobExecutionMode = (typeof AI_JOB_EXECUTION_MODES)[number];

export const FREE_MAX_CONCURRENT_AI_JOBS = 2;
export const DEFAULT_AI_JOB_MAX_REVISIONS = 2;

export function isAiJobTaskType(value: unknown): value is AiJobTaskType {
  return typeof value === 'string' && (AI_JOB_TASK_TYPES as readonly string[]).includes(value);
}

export function isAiJobStatus(value: unknown): value is AiJobStatus {
  return typeof value === 'string' && (AI_JOB_STATUSES as readonly string[]).includes(value);
}

export function isActiveAiJobStatus(status: AiJobStatus | string | null | undefined): boolean {
  return typeof status === 'string' && (ACTIVE_AI_JOB_STATUSES as readonly string[]).includes(status);
}

export function isTerminalAiJobStatus(status: AiJobStatus | string | null | undefined): boolean {
  return typeof status === 'string' && (TERMINAL_AI_JOB_STATUSES as readonly string[]).includes(status);
}

export function createAiJobId(): string {
  return `job_${randomUUID().replace(/-/g, '')}`;
}

export function scopeAiJobIdempotencyKey(
  userId: string,
  taskType: AiJobTaskType,
  rawKey: string,
): string {
  const trimmed = rawKey.trim();
  const prefix = `${userId}:${taskType}:`;
  return trimmed.startsWith(prefix) ? trimmed : `${prefix}${trimmed}`;
}

const aiJobMutexMap = new Map<string, Promise<unknown>>();

/**
 * Per-`jobId` async mutex serializing `/commit`, `/fail`, `/cancel`, and waitpoint
 * terminal close operations for the same job inside a single server process.
 */
export async function withAiJobLock<T>(jobId: string, fn: () => Promise<T>): Promise<T> {
  const prev = aiJobMutexMap.get(jobId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(
    () => gate,
    () => gate,
  );
  aiJobMutexMap.set(jobId, tail);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (aiJobMutexMap.get(jobId) === tail) {
      aiJobMutexMap.delete(jobId);
    }
  }
}

export type AiJobRecord = {
  jobId: string;
  idempotencyKey: string;
  ownerId: string;
  userId: string;
  boardOwnerId: string | null;
  boardId: string | null;
  workspaceId: string;
  projectId: string;
  taskType: AiJobTaskType;
  executionMode: AiJobExecutionMode;
  triggerRunId: string | null;
  queueName: string;
  status: AiJobStatus;
  currentStep: number;
  totalSteps: number;
  stepLabel: string;
  creditCost: number;
  charged: boolean;
  refundedAt: Date | null;
  draftId: string | null;
  waitpointTokenId: string | null;
  revisionCount: number;
  maxRevisions: number;
  lastCommitKey: string | null;
  inputSummary: string;
  stepArtifacts: Record<string, unknown> | null;
  resultRef: Record<string, unknown> | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ReserveAndChargeAiJobInput = {
  jobId?: string;
  idempotencyKey: string;
  ownerId: string;
  userId: string;
  boardOwnerId?: string | null;
  boardId?: string | null;
  workspaceId?: string;
  projectId?: string;
  taskType: AiJobTaskType;
  executionMode?: AiJobExecutionMode;
  queueName?: string;
  totalSteps?: number;
  stepLabel?: string;
  creditCost?: number;
  maxRevisions?: number;
  inputSummary?: string;
  stepArtifacts?: Record<string, unknown> | null;
  isPremium: boolean;
  maxFreeConcurrentJobs?: number;
  rlsCtx?: DbRlsContext;
};

export type ReserveAndChargeAiJobFailure =
  | {
      ok: false;
      code: 'ai_concurrency_limit_exceeded';
      status: 429;
      activeCount: number;
      limit: number;
    }
  | {
      ok: false;
      code: 'usage_limit_exceeded';
      status: 403;
    };

export type ReserveAndChargeAiJobResult =
  | {
      ok: true;
      deduplicated: boolean;
      effectiveIsPremium: boolean;
      job: AiJobRecord;
    }
  | ReserveAndChargeAiJobFailure;

export type AttachDispatchMetadataInput = {
  executionMode?: AiJobExecutionMode;
  triggerRunId?: string | null;
  queueName?: string;
};

export type UpdateJobProgressInput = {
  revisionRound?: number;
  status?: AiJobStatus;
  currentStep?: number;
  totalSteps?: number;
  stepLabel?: string;
  stepArtifactsPatch?: Record<string, unknown> | null;
  startedAt?: Date | null;
};

// Progress reports cannot spend or refund credits, publish results or consume a waitpoint.
// Check the persisted row inside the write lock, even if the route already read the job.
function acceptsProgress(job: AiJobRecord, patch: UpdateJobProgressInput): boolean {
  const round = patch.revisionRound ?? job.revisionCount;
  const status = patch.status ?? job.status;
  return round === job.revisionCount &&
    (status === 'running' || status === 'queued') &&
    !isStaleAiJobUpdate(job, status, round, patch.currentStep ?? job.currentStep);
}

export type RecordJobCommitInput = {
  commitKey: string;
  status: 'waiting_review' | 'completed';
  draftId?: string | null;
  waitpointTokenId?: string | null;
  resultRef: Record<string, unknown> | null;
  stepArtifactsPatch?: Record<string, unknown> | null;
  stepLabel?: string;
  currentStep?: number;
  completedAt?: Date | null;
};

export type RecordJobCommitResult = {
  job: AiJobRecord | null;
  deduplicated: boolean;
};

export type ConsumeWaitpointResult =
  | {
      ok: true;
      job: AiJobRecord;
    }
  | {
      ok: false;
      reason: 'not_found' | 'max_revisions_exceeded' | 'already_consumed';
      job: AiJobRecord | null;
    };

export type WaitpointTerminalOutcome = 'merged' | 'discarded' | 'waitpoint_expired';

export type RefundJobReason = {
  errorCode: string;
  errorMessage?: string;
  targetStatus?: 'refunded' | 'canceled';
  noRefund?: boolean;
  /** Only reconcile the exact run snapshot observed before querying the dispatcher. */
  expectedRun?: { runId: string; status: AiJobStatus; revisionCount: number; updatedAt: Date };
};

export type RefundJobResult = {
  refunded: boolean;
  job: AiJobRecord | null;
};

export type ListActiveJobsOptions = {
  recentCompletedWindowMs?: number;
};

export interface AiJobRepository {
  /** Lock the job before storing related output in the same database transaction. */
  withLockedJob?<T>(
    jobId: string,
    fn: (current: AiJobRecord, tx: typeof db) => Promise<T>,
  ): Promise<T>;
  reserveAndCharge(
    input: ReserveAndChargeAiJobInput,
    now: Date,
  ): Promise<ReserveAndChargeAiJobResult>;
  attachDispatchMetadata(
    jobId: string,
    metadata: AttachDispatchMetadataInput,
    now: Date,
  ): Promise<AiJobRecord | null>;
  updateProgress(
    jobId: string,
    patch: UpdateJobProgressInput,
    now: Date,
  ): Promise<AiJobRecord | null>;
  recordCommit(
    jobId: string,
    input: RecordJobCommitInput,
    now: Date,
  ): Promise<RecordJobCommitResult>;
  consumeWaitpointForRevision(
    jobId: string,
    expectedTokenId: string,
    now: Date,
  ): Promise<ConsumeWaitpointResult>;
  rollbackWaitpointConsumption(
    jobId: string,
    tokenId: string,
    now: Date,
  ): Promise<AiJobRecord | null>;
  completeWaitpointTerminal(
    jobId: string,
    outcome: WaitpointTerminalOutcome,
    now: Date,
    expectedRound?: number,
  ): Promise<AiJobRecord | null>;
  refundJobOnce(
    jobId: string,
    reason: RefundJobReason,
    now: Date,
  ): Promise<RefundJobResult>;
  listActiveForBoard(
    boardOwnerId: string,
    boardId: string,
    rlsCtx?: DbRlsContext,
    options?: ListActiveJobsOptions,
    now?: Date,
  ): Promise<AiJobRecord[]>;
  listActiveForOwner(
    ownerId: string,
    rlsCtx?: DbRlsContext,
    options?: ListActiveJobsOptions,
    now?: Date,
  ): Promise<AiJobRecord[]>;
  findById(jobId: string, rlsCtx?: DbRlsContext): Promise<AiJobRecord | null>;
  findByIdempotencyKey(
    ownerId: string,
    idempotencyKey: string,
    rlsCtx?: DbRlsContext,
  ): Promise<AiJobRecord | null>;
  findActiveByDraftId(draftId: string, rlsCtx?: DbRlsContext): Promise<AiJobRecord | null>;
}

class ReserveAbortError extends Error {
  constructor(readonly result: ReserveAndChargeAiJobFailure) {
    super(result.code);
  }
}

function asJsonRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return { ...(value as Record<string, unknown>) };
}

function normalizeExecutionMode(value: unknown): AiJobExecutionMode {
  return value === 'local_async' ? 'local_async' : 'trigger';
}

function normalizeTaskType(value: unknown): AiJobTaskType {
  return isAiJobTaskType(value) ? value : 'board-ai-generate';
}

function normalizeStatus(value: unknown): AiJobStatus {
  return isAiJobStatus(value) ? value : 'queued';
}

function defaultQueueNameFor(
  taskType: AiJobTaskType,
  executionMode: AiJobExecutionMode,
  isPremium: boolean,
): string {
  if (executionMode === 'local_async') return 'local';
  if (taskType === 'asset-generate-image') return 'ai-image';
  return isPremium ? 'ai-premium' : 'ai-free';
}

function cloneJobRecord(record: AiJobRecord): AiJobRecord {
  return {
    ...record,
    stepArtifacts: record.stepArtifacts ? { ...record.stepArtifacts } : null,
    resultRef: record.resultRef ? { ...record.resultRef } : null,
    refundedAt: record.refundedAt ? new Date(record.refundedAt.getTime()) : null,
    startedAt: record.startedAt ? new Date(record.startedAt.getTime()) : null,
    completedAt: record.completedAt ? new Date(record.completedAt.getTime()) : null,
    createdAt: new Date(record.createdAt.getTime()),
    updatedAt: new Date(record.updatedAt.getTime()),
  };
}

function toAiJobRecord(row: typeof aiJobs.$inferSelect): AiJobRecord {
  return {
    jobId: row.jobId,
    idempotencyKey: row.idempotencyKey,
    ownerId: row.ownerId,
    userId: row.userId,
    boardOwnerId: row.boardOwnerId ?? null,
    boardId: row.boardId ?? null,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    taskType: normalizeTaskType(row.taskType),
    executionMode: normalizeExecutionMode(row.executionMode),
    triggerRunId: row.triggerRunId ?? null,
    queueName: row.queueName,
    status: normalizeStatus(row.status),
    currentStep: row.currentStep,
    totalSteps: row.totalSteps,
    stepLabel: row.stepLabel,
    creditCost: row.creditCost,
    charged: row.charged,
    refundedAt: row.refundedAt ?? null,
    draftId: row.draftId ?? null,
    waitpointTokenId: row.waitpointTokenId ?? null,
    revisionCount: row.revisionCount,
    maxRevisions: row.maxRevisions,
    lastCommitKey: row.lastCommitKey ?? null,
    inputSummary: row.inputSummary,
    stepArtifacts: asJsonRecord(row.stepArtifacts),
    resultRef: asJsonRecord(row.resultRef),
    errorCode: row.errorCode ?? null,
    errorMessage: row.errorMessage ?? null,
    startedAt: row.startedAt ?? null,
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createPostgresAiJobRepository(
  database: typeof db = db,
): AiJobRepository {
  const run = async <T>(
    rlsCtx: DbRlsContext | undefined,
    fn: (tx: typeof db) => Promise<T>,
  ): Promise<T> => {
    if (typeof (database as { transaction?: unknown }).transaction === 'function') {
      if (rlsCtx) {
        return withRlsContext(rlsCtx, (tx) => fn(tx as unknown as typeof db), database as never);
      }
      return withSystemRlsContext((tx) => fn(tx as unknown as typeof db), database as never);
    }
    return fn(database);
  };

  return {
    async withLockedJob(jobId, fn) {
      return run(undefined, async (tx) => {
        const [row] = await tx.select().from(aiJobs).where(eq(aiJobs.jobId, jobId)).for('update').limit(1);
        if (!row) throw new Error('AI job disappeared before commit');
        return fn(toAiJobRecord(row), tx);
      });
    },

    async reserveAndCharge(input, now) {
      const creditCost = Math.max(1, Math.floor(input.creditCost ?? 1));
      const totalSteps = Math.max(1, Math.floor(input.totalSteps ?? 3));
      const maxRevisions = Math.max(0, Math.floor(input.maxRevisions ?? DEFAULT_AI_JOB_MAX_REVISIONS));
      const executionMode: AiJobExecutionMode = input.executionMode ?? 'trigger';
      const initialQueueName =
        input.queueName ?? defaultQueueNameFor(input.taskType, executionMode, input.isPremium);
      const maxConcurrent = Math.max(
        1,
        Math.floor(input.maxFreeConcurrentJobs ?? FREE_MAX_CONCURRENT_AI_JOBS),
      );
      const jobId = input.jobId?.trim() || createAiJobId();
      const scopedIdempotencyKey = scopeAiJobIdempotencyKey(
        input.userId,
        input.taskType,
        input.idempotencyKey,
      );

      try {
        return await run(undefined, async (tx) => {
          // 1. Atomic idempotent reservation via unique (owner_id, idempotency_key).
          // Key is namespaced by (userId, taskType) so same-org members never collide.
          const [inserted] = await tx
            .insert(aiJobs)
            .values({
              jobId,
              idempotencyKey: scopedIdempotencyKey,
              ownerId: input.ownerId,
              userId: input.userId,
              boardOwnerId: input.boardOwnerId ?? null,
              boardId: input.boardId ?? null,
              workspaceId: input.workspaceId ?? 'default',
              projectId: input.projectId ?? 'default',
              taskType: input.taskType,
              executionMode,
              triggerRunId: null,
              queueName: initialQueueName,
              status: 'queued',
              currentStep: 0,
              totalSteps,
              stepLabel: (input.stepLabel ?? '').trim().slice(0, 200),
              creditCost,
              charged: false,
              refundedAt: null,
              draftId: null,
              waitpointTokenId: null,
              revisionCount: 0,
              maxRevisions,
              lastCommitKey: null,
              inputSummary: (input.inputSummary ?? '').trim().slice(0, 500),
              stepArtifacts: input.stepArtifacts ?? null,
              resultRef: null,
              errorCode: null,
              errorMessage: null,
              startedAt: null,
              completedAt: null,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing({
              target: [aiJobs.ownerId, aiJobs.idempotencyKey],
            })
            .returning();

          if (!inserted) {
            const [existing] = await tx
              .select()
              .from(aiJobs)
              .where(
                and(
                  eq(aiJobs.ownerId, input.ownerId),
                  eq(aiJobs.idempotencyKey, scopedIdempotencyKey),
                ),
              )
              .limit(1);

            if (!existing) {
              throw new Error('Concurrent ai_jobs reservation conflict without existing row');
            }
            const [existingBilling] = await tx
              .select({ isPremium: userBilling.isPremium })
              .from(userBilling)
              .where(eq(userBilling.userId, input.ownerId))
              .limit(1);
            const effectiveIsPremium = Boolean(input.isPremium || existingBilling?.isPremium || !existing.charged);
            return {
              ok: true as const,
              deduplicated: true,
              effectiveIsPremium,
              job: toAiJobRecord(existing),
            };
          }

          // 2. Ensure billing row exists and lock it FOR UPDATE so concurrent new jobs
          // for the same owner serialize cleanly on both concurrency cap and quota.
          await tx
            .insert(userBilling)
            .values({ userId: input.ownerId, updatedAt: now })
            .onConflictDoNothing();

          const [billingRow] = await tx
            .select()
            .from(userBilling)
            .where(eq(userBilling.userId, input.ownerId))
            .for('update')
            .limit(1);

          const effectiveIsPremium = Boolean(input.isPremium || billingRow?.isPremium);
          const resolvedQueueName =
            input.queueName ?? defaultQueueNameFor(input.taskType, executionMode, effectiveIsPremium);

          // 3. Free tier concurrency guard (only counts queued/running; waiting_review = 0 slots).
          if (!effectiveIsPremium) {
            const inFlightRows = await tx
              .select({ jobId: aiJobs.jobId })
              .from(aiJobs)
              .where(
                and(
                  eq(aiJobs.ownerId, input.ownerId),
                  inArray(aiJobs.status, [...IN_FLIGHT_AI_JOB_STATUSES]),
                ),
              );

            if (inFlightRows.length > maxConcurrent) {
              throw new ReserveAbortError({
                ok: false,
                code: 'ai_concurrency_limit_exceeded',
                status: 429,
                activeCount: Math.max(0, inFlightRows.length - 1),
                limit: maxConcurrent,
              });
            }

            // 4. Atomic quota pre-charge.
            const [chargedBilling] = await tx
              .update(userBilling)
              .set({
                aiCount: sql`${userBilling.aiCount} + ${creditCost}`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(userBilling.userId, input.ownerId),
                  sql`${userBilling.aiCount} + ${creditCost} <= ${userBilling.aiLimit} + ${userBilling.extraCredits}`,
                ),
              )
              .returning({ userId: userBilling.userId });

            if (!chargedBilling) {
              throw new ReserveAbortError({
                ok: false,
                code: 'usage_limit_exceeded',
                status: 403,
              });
            }

            const [chargedJob] = await tx
              .update(aiJobs)
              .set({
                charged: true,
                queueName: resolvedQueueName,
                updatedAt: now,
              })
              .where(eq(aiJobs.jobId, inserted.jobId))
              .returning();

            return {
              ok: true as const,
              deduplicated: false,
              effectiveIsPremium: false,
              job: toAiJobRecord(chargedJob ?? { ...inserted, charged: true, queueName: resolvedQueueName }),
            };
          }

          let finalRow = inserted;
          if (resolvedQueueName !== inserted.queueName) {
            const [upgradedRow] = await tx
              .update(aiJobs)
              .set({
                queueName: resolvedQueueName,
                updatedAt: now,
              })
              .where(eq(aiJobs.jobId, inserted.jobId))
              .returning();
            if (upgradedRow) finalRow = upgradedRow;
          }

          return {
            ok: true as const,
            deduplicated: false,
            effectiveIsPremium: true,
            job: toAiJobRecord(finalRow),
          };
        });
      } catch (error) {
        if (error instanceof ReserveAbortError) {
          return error.result;
        }
        throw error;
      }
    },

    async attachDispatchMetadata(jobId, metadata, now) {
      return run(undefined, async (tx) => {
        const [updated] = await tx
          .update(aiJobs)
          .set({
            ...(metadata.executionMode !== undefined ? { executionMode: metadata.executionMode } : {}),
            ...(metadata.triggerRunId !== undefined ? { triggerRunId: metadata.triggerRunId } : {}),
            ...(metadata.queueName !== undefined ? { queueName: metadata.queueName } : {}),
            updatedAt: now,
          })
          .where(eq(aiJobs.jobId, jobId))
          .returning();

        return updated ? toAiJobRecord(updated) : null;
      });
    },

    async updateProgress(jobId, patch, now) {
      return run(undefined, async (tx) => {
        const [existing] = await tx
          .select()
          .from(aiJobs)
          .where(eq(aiJobs.jobId, jobId))
          .for('update')
          .limit(1);

        if (!existing) return null;
        if (!acceptsProgress(toAiJobRecord(existing), patch)) {
          return toAiJobRecord(existing);
        }

        const nextStepArtifacts =
          patch.stepArtifactsPatch === undefined
            ? undefined
            : patch.stepArtifactsPatch === null
              ? null
              : {
                  ...(asJsonRecord(existing.stepArtifacts) ?? {}),
                  ...patch.stepArtifactsPatch,
                };

        const nextStartedAt =
          patch.startedAt !== undefined
            ? patch.startedAt
            : patch.status === 'running' && !existing.startedAt
              ? now
              : undefined;

        const [updated] = await tx
          .update(aiJobs)
          .set({
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.currentStep !== undefined ? { currentStep: patch.currentStep } : {}),
            ...(patch.totalSteps !== undefined ? { totalSteps: patch.totalSteps } : {}),
            ...(patch.stepLabel !== undefined
              ? { stepLabel: patch.stepLabel.trim().slice(0, 200) }
              : {}),
            ...(nextStepArtifacts !== undefined ? { stepArtifacts: nextStepArtifacts } : {}),
            ...(nextStartedAt !== undefined ? { startedAt: nextStartedAt } : {}),
            updatedAt: now,
          })
          .where(eq(aiJobs.jobId, jobId))
          .returning();

        return updated ? toAiJobRecord(updated) : null;
      });
    },

    async recordCommit(jobId, input, now) {
      return run(undefined, async (tx) => {
        const [existing] = await tx
          .select()
          .from(aiJobs)
          .where(eq(aiJobs.jobId, jobId))
          .for('update')
          .limit(1);

        if (!existing) {
          return { job: null, deduplicated: false };
        }

        if (existing.lastCommitKey === input.commitKey) {
          return { job: toAiJobRecord(existing), deduplicated: true };
        }

        if (isTerminalAiJobStatus(existing.status)) {
          return { job: toAiJobRecord(existing), deduplicated: false };
        }

        const nextWaitpointTokenId =
          input.waitpointTokenId !== undefined
            ? input.waitpointTokenId
            : input.status === 'completed'
              ? null
              : existing.waitpointTokenId;

        const nextCompletedAt =
          input.completedAt !== undefined
            ? input.completedAt
            : input.status === 'completed'
              ? now
              : existing.completedAt;

        const nextStepArtifacts =
          input.stepArtifactsPatch === undefined
            ? undefined
            : input.stepArtifactsPatch === null
              ? null
              : {
                  ...(asJsonRecord(existing.stepArtifacts) ?? {}),
                  ...input.stepArtifactsPatch,
                };

        const [updated] = await tx
          .update(aiJobs)
          .set({
            lastCommitKey: input.commitKey,
            status: input.status,
            ...(input.draftId !== undefined ? { draftId: input.draftId } : {}),
            waitpointTokenId: nextWaitpointTokenId,
            resultRef: input.resultRef,
            ...(nextStepArtifacts !== undefined ? { stepArtifacts: nextStepArtifacts } : {}),
            ...(input.stepLabel !== undefined
              ? { stepLabel: input.stepLabel.trim().slice(0, 200) }
              : {}),
            currentStep: input.currentStep ?? existing.totalSteps,
            completedAt: nextCompletedAt,
            updatedAt: now,
          })
          .where(eq(aiJobs.jobId, jobId))
          .returning();

        return {
          job: updated ? toAiJobRecord(updated) : null,
          deduplicated: false,
        };
      });
    },

    async consumeWaitpointForRevision(jobId, expectedTokenId, now) {
      return run(undefined, async (tx) => {
        const [updated] = await tx
          .update(aiJobs)
          .set({
            revisionCount: sql`${aiJobs.revisionCount} + 1`,
            currentStep: 0,
            stepLabel: 'revising',
            waitpointTokenId: null,
            status: 'running',
            updatedAt: now,
          })
          .where(
            and(
              eq(aiJobs.jobId, jobId),
              eq(aiJobs.waitpointTokenId, expectedTokenId),
              eq(aiJobs.status, 'waiting_review'),
              lt(aiJobs.revisionCount, aiJobs.maxRevisions),
            ),
          )
          .returning();

        if (updated) {
          return { ok: true as const, job: toAiJobRecord(updated) };
        }

        const [existing] = await tx
          .select()
          .from(aiJobs)
          .where(eq(aiJobs.jobId, jobId))
          .limit(1);

        if (!existing) {
          return { ok: false as const, reason: 'not_found' as const, job: null };
        }

        if (
          existing.status === 'waiting_review' &&
          existing.waitpointTokenId === expectedTokenId &&
          existing.revisionCount >= existing.maxRevisions
        ) {
          return {
            ok: false as const,
            reason: 'max_revisions_exceeded' as const,
            job: toAiJobRecord(existing),
          };
        }

        return {
          ok: false as const,
          reason: 'already_consumed' as const,
          job: toAiJobRecord(existing),
        };
      });
    },

    async rollbackWaitpointConsumption(jobId, tokenId, now) {
      return run(undefined, async (tx) => {
        const [restored] = await tx
          .update(aiJobs)
          .set({
            status: 'waiting_review',
            currentStep: aiJobs.totalSteps,
            stepLabel: 'waiting_review',
            waitpointTokenId: tokenId,
            revisionCount: sql`GREATEST(${aiJobs.revisionCount} - 1, 0)`,
            updatedAt: now,
          })
          .where(
            and(
              eq(aiJobs.jobId, jobId),
              eq(aiJobs.status, 'running'),
              isNull(aiJobs.waitpointTokenId),
              gte(aiJobs.revisionCount, 1),
            ),
          )
          .returning();

        return restored ? toAiJobRecord(restored) : null;
      });
    },

    async completeWaitpointTerminal(jobId, outcome, now, expectedRound) {
      return run(undefined, async (tx) => {
        const [existing] = await tx
          .select()
          .from(aiJobs)
          .where(eq(aiJobs.jobId, jobId))
          .for('update')
          .limit(1);

        if (!existing) return null;
        if (isTerminalAiJobStatus(existing.status)) return toAiJobRecord(existing);
        if (expectedRound !== undefined &&
            (existing.status !== 'waiting_review' || existing.revisionCount !== expectedRound)) {
          return null;
        }

        const mergedResultRef: Record<string, unknown> = {
          ...(asJsonRecord(existing.resultRef) ?? {}),
          reviewOutcome: outcome,
        };

        const [updated] = await tx
          .update(aiJobs)
          .set({
            waitpointTokenId: null,
            status: 'completed',
            currentStep: existing.totalSteps,
            stepLabel: 'completed',
            resultRef: mergedResultRef,
            completedAt: now,
            updatedAt: now,
          })
          .where(eq(aiJobs.jobId, jobId))
          .returning();

        return updated ? toAiJobRecord(updated) : null;
      });
    },

    async refundJobOnce(jobId, reason, now) {
      return run(undefined, async (tx) => {
        const expected = reason.expectedRun;
        const sameRun = expected && and(
          eq(aiJobs.triggerRunId, expected.runId),
          eq(aiJobs.status, expected.status),
          eq(aiJobs.revisionCount, expected.revisionCount),
          eq(aiJobs.updatedAt, expected.updatedAt),
        );
        const targetChargedStatus = reason.targetStatus === 'canceled' ? 'canceled' : 'refunded';
        const errorMessage = reason.errorMessage?.slice(0, 500) ?? null;
        const releaseIdemKey = reason.errorCode === 'dispatch_failed';
        const idempotencyReleasePatch = releaseIdemKey
          ? { idempotencyKey: sql`${aiJobs.idempotencyKey} || ${`:dispatch_failed:${jobId}`}` }
          : {};

        // 1. Atomic CAS for charged, unrefunded jobs strictly BEFORE any output has been committed.
        // Once draft_id, last_commit_key, revision_count > 0, or waiting_review exists, credits are NEVER refunded.
        if (!reason.noRefund) {
          const [casRow] = await tx
            .update(aiJobs)
            .set({
              status: targetChargedStatus,
              refundedAt: now,
              waitpointTokenId: null,
              errorCode: reason.errorCode,
              errorMessage,
              completedAt: now,
              updatedAt: now,
              ...idempotencyReleasePatch,
            })
            .where(
              and(
                eq(aiJobs.jobId, jobId),
                sameRun,
                eq(aiJobs.charged, true),
                isNull(aiJobs.refundedAt),
                inArray(aiJobs.status, ['queued', 'running']),
                isNull(aiJobs.draftId),
                isNull(aiJobs.lastCommitKey),
                eq(aiJobs.revisionCount, 0),
              ),
            )
            .returning();

          if (casRow) {
            await tx
              .update(userBilling)
              .set({
                aiCount: sql`GREATEST(${userBilling.aiCount} - ${casRow.creditCost}, 0)`,
                updatedAt: now,
              })
              .where(eq(userBilling.userId, casRow.ownerId));

            return { refunded: true, job: toAiJobRecord(casRow) };
          }
        }

        // 2. Non-refundable non-terminal jobs (unbilled Premium, post-commit/waiting_review/revision, or noRefund)
        // transition cleanly to failed/canceled without modifying user_billing.ai_count.
        const [nonRefundedRow] = await tx
          .update(aiJobs)
          .set({
            status: reason.targetStatus === 'canceled' ? 'canceled' : 'failed',
            waitpointTokenId: null,
            errorCode: reason.errorCode,
            errorMessage,
            completedAt: now,
            updatedAt: now,
            ...idempotencyReleasePatch,
          })
          .where(
            and(
              eq(aiJobs.jobId, jobId),
              sameRun,
              notInArray(aiJobs.status, ['completed', 'failed', 'refunded', 'canceled']),
            ),
          )
          .returning();

        if (nonRefundedRow) {
          return { refunded: false, job: toAiJobRecord(nonRefundedRow) };
        }

        // 3. Replay on an already-refunded / already-completed / already-terminal job.
        const [existing] = await tx
          .select()
          .from(aiJobs)
          .where(eq(aiJobs.jobId, jobId))
          .limit(1);

        return {
          refunded: false,
          job: existing ? toAiJobRecord(existing) : null,
        };
      });
    },

    async listActiveForBoard(boardOwnerId, boardId, rlsCtx, options = {}, now = new Date()) {
      return run(rlsCtx, async (tx) => {
        const recentWindowMs = Math.max(0, options.recentCompletedWindowMs ?? 0);
        const statusCondition =
          recentWindowMs > 0
            ? or(
                inArray(aiJobs.status, [...ACTIVE_AI_JOB_STATUSES]),
                and(
                  inArray(aiJobs.status, [...TERMINAL_AI_JOB_STATUSES]),
                  gte(aiJobs.completedAt, new Date(now.getTime() - recentWindowMs)),
                ),
              )
            : inArray(aiJobs.status, [...ACTIVE_AI_JOB_STATUSES]);

        const rows = await tx
          .select()
          .from(aiJobs)
          .where(
            and(
              eq(aiJobs.boardOwnerId, boardOwnerId),
              eq(aiJobs.boardId, boardId),
              statusCondition,
            ),
          )
          .orderBy(desc(aiJobs.createdAt));

        return rows.map(toAiJobRecord);
      });
    },

    async listActiveForOwner(ownerId, rlsCtx, options = {}, now = new Date()) {
      return run(rlsCtx, async (tx) => {
        const recentWindowMs = Math.max(0, options.recentCompletedWindowMs ?? 0);
        const statusCondition =
          recentWindowMs > 0
            ? or(
                inArray(aiJobs.status, [...ACTIVE_AI_JOB_STATUSES]),
                and(
                  inArray(aiJobs.status, [...TERMINAL_AI_JOB_STATUSES]),
                  gte(aiJobs.completedAt, new Date(now.getTime() - recentWindowMs)),
                ),
              )
            : inArray(aiJobs.status, [...ACTIVE_AI_JOB_STATUSES]);

        const rows = await tx
          .select()
          .from(aiJobs)
          .where(and(eq(aiJobs.ownerId, ownerId), statusCondition))
          .orderBy(desc(aiJobs.createdAt));

        return rows.map(toAiJobRecord);
      });
    },

    async findById(jobId, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const [row] = await tx
          .select()
          .from(aiJobs)
          .where(eq(aiJobs.jobId, jobId))
          .limit(1);
        return row ? toAiJobRecord(row) : null;
      });
    },

    async findByIdempotencyKey(ownerId, idempotencyKey, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const [row] = await tx
          .select()
          .from(aiJobs)
          .where(
            and(
              eq(aiJobs.ownerId, ownerId),
              eq(aiJobs.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1);
        return row ? toAiJobRecord(row) : null;
      });
    },

    async findActiveByDraftId(draftId, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const [row] = await tx
          .select()
          .from(aiJobs)
          .where(
            and(
              eq(aiJobs.draftId, draftId),
              inArray(aiJobs.status, [...ACTIVE_AI_JOB_STATUSES]),
            ),
          )
          .orderBy(desc(aiJobs.updatedAt), desc(aiJobs.createdAt))
          .limit(1);
        return row ? toAiJobRecord(row) : null;
      });
    },
  };
}

export type InMemoryBillingRow = {
  userId: string;
  isPremium: boolean;
  aiCount: number;
  aiLimit: number;
  extraCredits: number;
};

export type InMemoryAiJobRepositoryOptions = {
  initialJobs?: AiJobRecord[];
  initialBilling?: Array<Partial<InMemoryBillingRow> & { userId: string }>;
};

export function createInMemoryAiJobRepository(
  options: InMemoryAiJobRepositoryOptions = {},
) {
  const jobs = new Map<string, AiJobRecord>();
  const idempotencyIndex = new Map<string, string>();
  const billing = new Map<string, InMemoryBillingRow>();

  const idempotencyKeyFor = (ownerId: string, idempotencyKey: string) =>
    `${ownerId}\u0000${idempotencyKey}`;

  const getOrCreateBilling = (ownerId: string): InMemoryBillingRow => {
    let row = billing.get(ownerId);
    if (!row) {
      row = {
        userId: ownerId,
        isPremium: false,
        aiCount: 0,
        aiLimit: FREE_AI_GENERATION_LIMIT,
        extraCredits: 0,
      };
      billing.set(ownerId, row);
    }
    return row;
  };

  for (const row of options.initialBilling ?? []) {
    billing.set(row.userId, {
      userId: row.userId,
      isPremium: row.isPremium ?? false,
      aiCount: row.aiCount ?? 0,
      aiLimit: row.aiLimit ?? FREE_AI_GENERATION_LIMIT,
      extraCredits: row.extraCredits ?? 0,
    });
  }

  for (const job of options.initialJobs ?? []) {
    const copy = cloneJobRecord(job);
    jobs.set(copy.jobId, copy);
    idempotencyIndex.set(idempotencyKeyFor(copy.ownerId, copy.idempotencyKey), copy.jobId);
  }

  const sortNewestFirst = (rows: AiJobRecord[]) =>
    [...rows].sort(
      (a, b) =>
        b.createdAt.getTime() - a.createdAt.getTime() ||
        b.updatedAt.getTime() - a.updatedAt.getTime(),
    );

  const matchesActiveOrRecent = (
    job: AiJobRecord,
    recentWindowMs: number,
    now: Date,
  ): boolean => {
    if (isActiveAiJobStatus(job.status)) return true;
    if (
      recentWindowMs > 0 &&
      isTerminalAiJobStatus(job.status) &&
      job.completedAt &&
      job.completedAt.getTime() >= now.getTime() - recentWindowMs
    ) {
      return true;
    }
    return false;
  };

  const repo: AiJobRepository & {
    clear(): void;
    all(): AiJobRecord[];
    getBilling(ownerId: string): InMemoryBillingRow;
    setBilling(
      ownerId: string,
      patch: Partial<Omit<InMemoryBillingRow, 'userId'>>,
    ): InMemoryBillingRow;
    addCredits(ownerId: string, amount: number): InMemoryBillingRow;
  } = {
    clear() {
      jobs.clear();
      idempotencyIndex.clear();
      billing.clear();
    },

    all() {
      return Array.from(jobs.values()).map(cloneJobRecord);
    },

    getBilling(ownerId) {
      return { ...getOrCreateBilling(ownerId) };
    },

    setBilling(ownerId, patch) {
      const existing = getOrCreateBilling(ownerId);
      const updated: InMemoryBillingRow = {
        ...existing,
        ...patch,
      };
      billing.set(ownerId, updated);
      return { ...updated };
    },

    addCredits(ownerId, amount) {
      const existing = getOrCreateBilling(ownerId);
      existing.extraCredits += amount;
      return { ...existing };
    },

    async reserveAndCharge(input, now) {
      // Synchronous check-and-write gives linearizable atomic transaction semantics
      // even under concurrent Promise.all invocations.
      const scopedIdempotencyKey = scopeAiJobIdempotencyKey(
        input.userId,
        input.taskType,
        input.idempotencyKey,
      );
      const idemKey = idempotencyKeyFor(input.ownerId, scopedIdempotencyKey);
      const existingJobId = idempotencyIndex.get(idemKey);
      if (existingJobId) {
        const existing = jobs.get(existingJobId);
        if (existing) {
          const existingBilling = getOrCreateBilling(input.ownerId);
          const effectiveIsPremium = Boolean(
            input.isPremium || existingBilling.isPremium || !existing.charged,
          );
          return {
            ok: true,
            deduplicated: true,
            effectiveIsPremium,
            job: cloneJobRecord(existing),
          };
        }
      }

      const creditCost = Math.max(1, Math.floor(input.creditCost ?? 1));
      const totalSteps = Math.max(1, Math.floor(input.totalSteps ?? 3));
      const maxRevisions = Math.max(
        0,
        Math.floor(input.maxRevisions ?? DEFAULT_AI_JOB_MAX_REVISIONS),
      );
      const executionMode: AiJobExecutionMode = input.executionMode ?? 'trigger';
      const maxConcurrent = Math.max(
        1,
        Math.floor(input.maxFreeConcurrentJobs ?? FREE_MAX_CONCURRENT_AI_JOBS),
      );

      const billingRow = getOrCreateBilling(input.ownerId);
      const effectiveIsPremium = Boolean(input.isPremium || billingRow.isPremium);
      const queueName =
        input.queueName ?? defaultQueueNameFor(input.taskType, executionMode, effectiveIsPremium);

      let charged = false;
      if (!effectiveIsPremium) {
        let activeInFlightCount = 0;
        for (const existing of jobs.values()) {
          if (
            existing.ownerId === input.ownerId &&
            (existing.status === 'queued' || existing.status === 'running')
          ) {
            activeInFlightCount += 1;
          }
        }
        if (activeInFlightCount >= maxConcurrent) {
          return {
            ok: false,
            code: 'ai_concurrency_limit_exceeded',
            status: 429,
            activeCount: activeInFlightCount,
            limit: maxConcurrent,
          };
        }

        if (billingRow.aiCount + creditCost > billingRow.aiLimit + billingRow.extraCredits) {
          return {
            ok: false,
            code: 'usage_limit_exceeded',
            status: 403,
          };
        }

        billingRow.aiCount += creditCost;
        charged = true;
      }

      const jobId = input.jobId?.trim() || createAiJobId();
      const record: AiJobRecord = {
        jobId,
        idempotencyKey: scopedIdempotencyKey,
        ownerId: input.ownerId,
        userId: input.userId,
        boardOwnerId: input.boardOwnerId ?? null,
        boardId: input.boardId ?? null,
        workspaceId: input.workspaceId ?? 'default',
        projectId: input.projectId ?? 'default',
        taskType: input.taskType,
        executionMode,
        triggerRunId: null,
        queueName,
        status: 'queued',
        currentStep: 0,
        totalSteps,
        stepLabel: (input.stepLabel ?? '').trim().slice(0, 200),
        creditCost,
        charged,
        refundedAt: null,
        draftId: null,
        waitpointTokenId: null,
        revisionCount: 0,
        maxRevisions,
        lastCommitKey: null,
        inputSummary: (input.inputSummary ?? '').trim().slice(0, 500),
        stepArtifacts: input.stepArtifacts ? { ...input.stepArtifacts } : null,
        resultRef: null,
        errorCode: null,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        createdAt: new Date(now.getTime()),
        updatedAt: new Date(now.getTime()),
      };

      jobs.set(jobId, record);
      idempotencyIndex.set(idemKey, jobId);

      return {
        ok: true,
        deduplicated: false,
        effectiveIsPremium,
        job: cloneJobRecord(record),
      };
    },

    async attachDispatchMetadata(jobId, metadata, now) {
      const existing = jobs.get(jobId);
      if (!existing) return null;
      if (metadata.executionMode !== undefined) existing.executionMode = metadata.executionMode;
      if (metadata.triggerRunId !== undefined) existing.triggerRunId = metadata.triggerRunId;
      if (metadata.queueName !== undefined) existing.queueName = metadata.queueName;
      existing.updatedAt = new Date(now.getTime());
      return cloneJobRecord(existing);
    },

    async updateProgress(jobId, patch, now) {
      const existing = jobs.get(jobId);
      if (!existing) return null;
      if (!acceptsProgress(existing, patch)) {
        return cloneJobRecord(existing);
      }

      if (patch.status !== undefined) existing.status = patch.status;
      if (patch.currentStep !== undefined) existing.currentStep = patch.currentStep;
      if (patch.totalSteps !== undefined) existing.totalSteps = patch.totalSteps;
      if (patch.stepLabel !== undefined) existing.stepLabel = patch.stepLabel.trim().slice(0, 200);
      if (patch.stepArtifactsPatch !== undefined) {
        existing.stepArtifacts =
          patch.stepArtifactsPatch === null
            ? null
            : {
                ...(existing.stepArtifacts ?? {}),
                ...patch.stepArtifactsPatch,
              };
      }
      if (patch.startedAt !== undefined) {
        existing.startedAt = patch.startedAt ? new Date(patch.startedAt.getTime()) : null;
      } else if (patch.status === 'running' && !existing.startedAt) {
        existing.startedAt = new Date(now.getTime());
      }
      existing.updatedAt = new Date(now.getTime());
      return cloneJobRecord(existing);
    },

    async recordCommit(jobId, input, now) {
      const existing = jobs.get(jobId);
      if (!existing) return { job: null, deduplicated: false };

      if (existing.lastCommitKey === input.commitKey) {
        return { job: cloneJobRecord(existing), deduplicated: true };
      }

      if (isTerminalAiJobStatus(existing.status)) {
        return { job: cloneJobRecord(existing), deduplicated: false };
      }

      existing.lastCommitKey = input.commitKey;
      existing.status = input.status;
      if (input.draftId !== undefined) existing.draftId = input.draftId;
      if (input.waitpointTokenId !== undefined) {
        existing.waitpointTokenId = input.waitpointTokenId;
      } else if (input.status === 'completed') {
        existing.waitpointTokenId = null;
      }
      existing.resultRef = input.resultRef ? { ...input.resultRef } : null;
      if (input.stepArtifactsPatch !== undefined) {
        existing.stepArtifacts =
          input.stepArtifactsPatch === null
            ? null
            : {
                ...(existing.stepArtifacts ?? {}),
                ...input.stepArtifactsPatch,
              };
      }
      if (input.stepLabel !== undefined) {
        existing.stepLabel = input.stepLabel.trim().slice(0, 200);
      }
      existing.currentStep = input.currentStep ?? existing.totalSteps;
      if (input.completedAt !== undefined) {
        existing.completedAt = input.completedAt ? new Date(input.completedAt.getTime()) : null;
      } else if (input.status === 'completed') {
        existing.completedAt = new Date(now.getTime());
      }
      existing.updatedAt = new Date(now.getTime());

      return { job: cloneJobRecord(existing), deduplicated: false };
    },

    async consumeWaitpointForRevision(jobId, expectedTokenId, now) {
      const existing = jobs.get(jobId);
      if (!existing) {
        return { ok: false, reason: 'not_found', job: null };
      }

      if (
        existing.status === 'waiting_review' &&
        existing.waitpointTokenId === expectedTokenId &&
        existing.revisionCount < existing.maxRevisions
      ) {
        existing.revisionCount += 1;
        existing.currentStep = 0;
        existing.stepLabel = 'revising';
        existing.waitpointTokenId = null;
        existing.status = 'running';
        existing.updatedAt = new Date(now.getTime());
        return { ok: true, job: cloneJobRecord(existing) };
      }

      if (
        existing.status === 'waiting_review' &&
        existing.waitpointTokenId === expectedTokenId &&
        existing.revisionCount >= existing.maxRevisions
      ) {
        return {
          ok: false,
          reason: 'max_revisions_exceeded',
          job: cloneJobRecord(existing),
        };
      }

      return {
        ok: false,
        reason: 'already_consumed',
        job: cloneJobRecord(existing),
      };
    },

    async rollbackWaitpointConsumption(jobId, tokenId, now) {
      const existing = jobs.get(jobId);
      if (
        !existing ||
        existing.status !== 'running' ||
        existing.waitpointTokenId !== null ||
        existing.revisionCount < 1
      ) {
        return null;
      }
      existing.status = 'waiting_review';
      existing.currentStep = existing.totalSteps;
      existing.stepLabel = 'waiting_review';
      existing.waitpointTokenId = tokenId;
      existing.revisionCount = Math.max(0, existing.revisionCount - 1);
      existing.updatedAt = new Date(now.getTime());
      return cloneJobRecord(existing);
    },

    async completeWaitpointTerminal(jobId, outcome, now, expectedRound) {
      const existing = jobs.get(jobId);
      if (!existing) return null;
      if (isTerminalAiJobStatus(existing.status)) return cloneJobRecord(existing);
      if (expectedRound !== undefined &&
          (existing.status !== 'waiting_review' || existing.revisionCount !== expectedRound)) {
        return null;
      }

      existing.waitpointTokenId = null;
      existing.status = 'completed';
      existing.currentStep = existing.totalSteps;
      existing.stepLabel = 'completed';
      existing.resultRef = {
        ...(existing.resultRef ?? {}),
        reviewOutcome: outcome,
      };
      existing.completedAt = new Date(now.getTime());
      existing.updatedAt = new Date(now.getTime());
      return cloneJobRecord(existing);
    },

    async refundJobOnce(jobId, reason, now) {
      const existing = jobs.get(jobId);
      if (!existing) {
        return { refunded: false, job: null };
      }

      const expected = reason.expectedRun;
      if (expected && (
        existing.triggerRunId !== expected.runId || existing.status !== expected.status ||
        existing.revisionCount !== expected.revisionCount ||
        existing.updatedAt.getTime() !== expected.updatedAt.getTime()
      )) {
        return { refunded: false, job: cloneJobRecord(existing) };
      }

      const errorMessage = reason.errorMessage?.slice(0, 500) ?? null;
      const releaseIdemKeyIfNeeded = () => {
        if (reason.errorCode !== 'dispatch_failed') return;
        const oldIdxKey = idempotencyKeyFor(existing.ownerId, existing.idempotencyKey);
        if (idempotencyIndex.get(oldIdxKey) === existing.jobId) {
          idempotencyIndex.delete(oldIdxKey);
        }
        existing.idempotencyKey = `${existing.idempotencyKey}:dispatch_failed:${jobId}`;
        idempotencyIndex.set(
          idempotencyKeyFor(existing.ownerId, existing.idempotencyKey),
          existing.jobId,
        );
      };

      const canRefundBeforeOutput =
        !reason.noRefund &&
        existing.charged &&
        existing.refundedAt === null &&
        (existing.status === 'queued' || existing.status === 'running') &&
        existing.draftId === null &&
        existing.lastCommitKey === null &&
        existing.revisionCount === 0;

      if (canRefundBeforeOutput) {
        existing.status = reason.targetStatus === 'canceled' ? 'canceled' : 'refunded';
        existing.refundedAt = new Date(now.getTime());
        existing.waitpointTokenId = null;
        existing.errorCode = reason.errorCode;
        existing.errorMessage = errorMessage;
        existing.completedAt = new Date(now.getTime());
        existing.updatedAt = new Date(now.getTime());
        releaseIdemKeyIfNeeded();

        const billingRow = getOrCreateBilling(existing.ownerId);
        billingRow.aiCount = Math.max(billingRow.aiCount - existing.creditCost, 0);

        return { refunded: true, job: cloneJobRecord(existing) };
      }

      if (!isTerminalAiJobStatus(existing.status)) {
        existing.status = reason.targetStatus === 'canceled' ? 'canceled' : 'failed';
        existing.waitpointTokenId = null;
        existing.errorCode = reason.errorCode;
        existing.errorMessage = errorMessage;
        existing.completedAt = new Date(now.getTime());
        existing.updatedAt = new Date(now.getTime());
        releaseIdemKeyIfNeeded();

        return { refunded: false, job: cloneJobRecord(existing) };
      }

      return { refunded: false, job: cloneJobRecord(existing) };
    },

    async listActiveForBoard(boardOwnerId, boardId, _rlsCtx, options = {}, now = new Date()) {
      const recentWindowMs = Math.max(0, options.recentCompletedWindowMs ?? 0);
      const matching = Array.from(jobs.values()).filter(
        (job) =>
          job.boardOwnerId === boardOwnerId &&
          job.boardId === boardId &&
          matchesActiveOrRecent(job, recentWindowMs, now),
      );
      return sortNewestFirst(matching).map(cloneJobRecord);
    },

    async listActiveForOwner(ownerId, _rlsCtx, options = {}, now = new Date()) {
      const recentWindowMs = Math.max(0, options.recentCompletedWindowMs ?? 0);
      const matching = Array.from(jobs.values()).filter(
        (job) =>
          job.ownerId === ownerId &&
          matchesActiveOrRecent(job, recentWindowMs, now),
      );
      return sortNewestFirst(matching).map(cloneJobRecord);
    },

    async findById(jobId) {
      const found = jobs.get(jobId);
      return found ? cloneJobRecord(found) : null;
    },

    async findByIdempotencyKey(ownerId, idempotencyKey) {
      const jobId = idempotencyIndex.get(idempotencyKeyFor(ownerId, idempotencyKey));
      if (!jobId) return null;
      const found = jobs.get(jobId);
      return found ? cloneJobRecord(found) : null;
    },

    async findActiveByDraftId(draftId) {
      const matching = Array.from(jobs.values()).filter(
        (job) => job.draftId === draftId && isActiveAiJobStatus(job.status),
      );
      const sorted = [...matching].sort(
        (a, b) =>
          b.updatedAt.getTime() - a.updatedAt.getTime() ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
      return sorted[0] ? cloneJobRecord(sorted[0]) : null;
    },
  };

  return repo;
}

export type AiJobService = ReturnType<typeof createAiJobService>;

export function createAiJobService(
  repo: AiJobRepository = createPostgresAiJobRepository(),
  options: { now?: () => Date } = {},
) {
  const getNow = options.now ?? (() => new Date());

  return {
    repo,

    reserveAndChargeAiJob(input: ReserveAndChargeAiJobInput): Promise<ReserveAndChargeAiJobResult> {
      return repo.reserveAndCharge(input, getNow());
    },

    attachDispatchMetadata(
      jobId: string,
      metadata: AttachDispatchMetadataInput,
    ): Promise<AiJobRecord | null> {
      return repo.attachDispatchMetadata(jobId, metadata, getNow());
    },

    updateJobProgress(
      jobId: string,
      patch: UpdateJobProgressInput,
    ): Promise<AiJobRecord | null> {
      return repo.updateProgress(jobId, patch, getNow());
    },

    recordJobCommit(
      jobId: string,
      input: RecordJobCommitInput,
    ): Promise<RecordJobCommitResult> {
      return repo.recordCommit(jobId, input, getNow());
    },

    consumeWaitpointForRevision(
      jobId: string,
      expectedTokenId: string,
    ): Promise<ConsumeWaitpointResult> {
      return repo.consumeWaitpointForRevision(jobId, expectedTokenId, getNow());
    },

    rollbackWaitpointConsumption(
      jobId: string,
      tokenId: string,
    ): Promise<AiJobRecord | null> {
      return repo.rollbackWaitpointConsumption(jobId, tokenId, getNow());
    },

    completeWaitpointTerminal(
      jobId: string,
      outcome: WaitpointTerminalOutcome,
      expectedRound?: number,
    ): Promise<AiJobRecord | null> {
      return repo.completeWaitpointTerminal(jobId, outcome, getNow(), expectedRound);
    },

    refundJobOnce(jobId: string, reason: RefundJobReason): Promise<RefundJobResult> {
      return repo.refundJobOnce(jobId, reason, getNow());
    },

    listActiveJobsForBoard(
      boardOwnerId: string,
      boardId: string,
      rlsCtx?: DbRlsContext,
      listOptions?: ListActiveJobsOptions,
    ): Promise<AiJobRecord[]> {
      return repo.listActiveForBoard(boardOwnerId, boardId, rlsCtx, listOptions, getNow());
    },

    listActiveJobsForOwner(
      ownerId: string,
      rlsCtx?: DbRlsContext,
      listOptions?: ListActiveJobsOptions,
    ): Promise<AiJobRecord[]> {
      return repo.listActiveForOwner(ownerId, rlsCtx, listOptions, getNow());
    },

    getJobById(jobId: string, rlsCtx?: DbRlsContext): Promise<AiJobRecord | null> {
      return repo.findById(jobId, rlsCtx);
    },

    findByIdempotencyKey(
      ownerId: string,
      idempotencyKey: string,
      rlsCtx?: DbRlsContext,
    ): Promise<AiJobRecord | null> {
      return repo.findByIdempotencyKey(ownerId, idempotencyKey, rlsCtx);
    },

    findActiveJobByDraftId(draftId: string, rlsCtx?: DbRlsContext): Promise<AiJobRecord | null> {
      return repo.findActiveByDraftId(draftId, rlsCtx);
    },
  };
}

export const defaultAiJobService = createAiJobService();

export const reserveAndChargeAiJob = (input: ReserveAndChargeAiJobInput) =>
  defaultAiJobService.reserveAndChargeAiJob(input);

export const attachDispatchMetadata = (
  jobId: string,
  metadata: AttachDispatchMetadataInput,
) => defaultAiJobService.attachDispatchMetadata(jobId, metadata);

export const updateJobProgress = (jobId: string, patch: UpdateJobProgressInput) =>
  defaultAiJobService.updateJobProgress(jobId, patch);

export const recordJobCommit = (jobId: string, input: RecordJobCommitInput) =>
  defaultAiJobService.recordJobCommit(jobId, input);

export const consumeWaitpointForRevision = (jobId: string, expectedTokenId: string) =>
  defaultAiJobService.consumeWaitpointForRevision(jobId, expectedTokenId);

export const rollbackWaitpointConsumption = (jobId: string, tokenId: string) =>
  defaultAiJobService.rollbackWaitpointConsumption(jobId, tokenId);

export const completeWaitpointTerminal = (
  jobId: string,
  outcome: WaitpointTerminalOutcome,
  expectedRound?: number,
) => defaultAiJobService.completeWaitpointTerminal(jobId, outcome, expectedRound);

export const refundJobOnce = (jobId: string, reason: RefundJobReason) =>
  defaultAiJobService.refundJobOnce(jobId, reason);

export const listActiveJobsForBoard = (
  boardOwnerId: string,
  boardId: string,
  rlsCtx?: DbRlsContext,
  options?: ListActiveJobsOptions,
) => defaultAiJobService.listActiveJobsForBoard(boardOwnerId, boardId, rlsCtx, options);

export const listActiveJobsForOwner = (
  ownerId: string,
  rlsCtx?: DbRlsContext,
  options?: ListActiveJobsOptions,
) => defaultAiJobService.listActiveJobsForOwner(ownerId, rlsCtx, options);

export const getJobById = (jobId: string, rlsCtx?: DbRlsContext) =>
  defaultAiJobService.getJobById(jobId, rlsCtx);

export const findActiveJobByDraftId = (draftId: string, rlsCtx?: DbRlsContext) =>
  defaultAiJobService.findActiveJobByDraftId(draftId, rlsCtx);

export function serializeAiJobPublicSummary(
  job: AiJobRecord,
  options: {
    publicAccessToken?: string | null;
    triggerApiUrl?: string;
  } = {},
): AiJobPublicSummary {
  const triggerApiUrl =
    options.triggerApiUrl ??
    (job.executionMode === 'trigger'
      ? process.env.TRIGGER_API_URL?.trim() || undefined
      : undefined);

  return {
    jobId: job.jobId,
    taskType: job.taskType,
    status: job.status,
    mode: job.executionMode,
    runId: job.triggerRunId,
    publicAccessToken: options.publicAccessToken ?? null,
    ...(triggerApiUrl ? { triggerApiUrl } : {}),
    boardId: job.boardId,
    boardOwnerId: job.boardOwnerId,
    draftId: job.draftId,
    currentStep: job.currentStep,
    totalSteps: job.totalSteps,
    stepLabel: job.stepLabel,
    revisionCount: job.revisionCount,
    maxRevisions: job.maxRevisions,
    inputSummary: job.inputSummary,
    resultRef: job.resultRef,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}
