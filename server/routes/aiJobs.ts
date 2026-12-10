import { randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/bun';
import { Hono, type Context } from 'hono';
import {
  isActiveAiJobStatus,
  isAiJobTaskType,
  type AiJobPayloadByType,
  type AiJobPublicSummary,
  type AiJobTaskType,
} from '../../shared/aiJobs';
import { canEditBoard, type BoardRole } from '../../shared/collaboration';
import {
  serializeAiJobPublicSummary,
  withAiJobLock,
  type AiJobRecord,
  type AiJobService,
} from '../aiJobs';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import { defaultBoardDraftService, type BoardDraftService } from '../boardDrafts';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import { buildRlsContextFromAuth, type DbRlsContext } from '../db/rls';
import type { JobDispatcher } from '../jobs/dispatcher';
import { resolveCallerPremiumStatus } from '../lib/aiUsage';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import { trackAttributionMilestoneSafely } from '../lib/attribution';
import { aiJobService as defaultAiJobService, jobDispatcher as defaultJobDispatcher } from '../lib/services';
import { normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';

export const DEFAULT_STALE_JOB_THRESHOLD_MS = 300_000;
export const DEFAULT_RECENT_COMPLETED_WINDOW_MS = 120_000;
export const DEFAULT_PUBLIC_TOKEN_TTL = '15m';

const TERMINAL_FAILED_RUN_STATUSES = new Set([
  'FAILED',
  'CRASHED',
  'CANCELED',
  'SYSTEM_FAILURE',
  'EXPIRED',
  'TIMED_OUT',
]);

export type AiJobsRoutesDeps = {
  aiJobService?: AiJobService;
  jobDispatcher?: JobDispatcher;
  draftService?: BoardDraftService;
  roomManager?: CollaborationRoomManager;
  authenticate?: typeof getAuthScope;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
  staleThresholdMs?: number;
  recentCompletedWindowMs?: number;
  now?: () => Date;
};

export function isAsyncAiRequest(
  context: Context,
  body?: Record<string, unknown> | null,
): boolean {
  const modeHeader = context.req.header('x-ai-execution-mode')?.trim().toLowerCase();
  if (modeHeader === 'async') return true;
  if (body && body.async === true) return true;
  return false;
}

export function extractIdempotencyKey(
  context: Context,
  body?: Record<string, unknown> | null,
): string {
  const fromHeader = context.req.header('idempotency-key')?.trim();
  if (fromHeader) return fromHeader.slice(0, 200);
  const fromBody =
    body && typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  if (fromBody) return fromBody.slice(0, 200);
  return randomUUID();
}

export type EnqueueAsyncAiJobInput<TTaskType extends AiJobTaskType> = {
  context: Context;
  scope: AuthScope;
  body: Record<string, unknown>;
  taskType: TTaskType;
  payload: Omit<AiJobPayloadByType[TTaskType], 'jobId'>;
  boardId?: string | null;
  boardOwnerId?: string | null;
  workspaceId: string;
  projectId: string;
  totalSteps?: number;
  inputSummary?: string;
  stepArtifacts?: Record<string, unknown> | null;
  aiJobService?: AiJobService;
  jobDispatcher?: JobDispatcher;
};

function stripShareToken<T extends Record<string, unknown>>(obj: T): T {
  if (!('shareToken' in obj)) return obj;
  const { shareToken: _omitted, ...rest } = obj;
  return rest as T;
}

export async function enqueueAsyncAiJob<TTaskType extends AiJobTaskType>(
  input: EnqueueAsyncAiJobInput<TTaskType>,
): Promise<Response> {
  const service = input.aiJobService ?? defaultAiJobService;
  const dispatcher = input.jobDispatcher ?? defaultJobDispatcher;
  const ownerId = input.scope.dataOwnerId;
  const isPremium = resolveCallerPremiumStatus(input.scope, ownerId);
  const rawIdempotencyKey = extractIdempotencyKey(input.context, input.body);
  const sanitizedStepArtifacts = input.stepArtifacts
    ? stripShareToken({ ...input.stepArtifacts })
    : null;

  const reserved = await service.reserveAndChargeAiJob({
    idempotencyKey: rawIdempotencyKey,
    ownerId,
    userId: input.scope.actorUserId,
    boardOwnerId: input.boardOwnerId ?? null,
    boardId: input.boardId ?? null,
    workspaceId: input.workspaceId,
    projectId: input.projectId,
    taskType: input.taskType,
    executionMode: dispatcher.mode,
    totalSteps: input.totalSteps ?? 3,
    stepLabel: 'queued',
    inputSummary: input.inputSummary ?? '',
    stepArtifacts: sanitizedStepArtifacts,
    isPremium,
  });

  if (!reserved.ok) {
    if (reserved.code === 'ai_concurrency_limit_exceeded') {
      return input.context.json(
        {
          error: reserved.code,
          code: reserved.code,
          activeCount: reserved.activeCount,
          limit: reserved.limit,
        },
        429,
      );
    }
    return input.context.json(
      {
        error: reserved.code,
        code: reserved.code,
      },
      403,
    );
  }

  if (reserved.deduplicated) {
    let publicAccessToken: string | null = null;
    if (
      reserved.job.executionMode === 'trigger' &&
      reserved.job.triggerRunId &&
      isActiveAiJobStatus(reserved.job.status)
    ) {
      publicAccessToken = await dispatcher
        .createReadToken(reserved.job.triggerRunId, DEFAULT_PUBLIC_TOKEN_TTL)
        .catch(() => null);
    }
    return input.context.json(
      {
        accepted: true,
        deduplicated: true,
        job: serializeAiJobPublicSummary(reserved.job, { publicAccessToken }),
      },
      202,
    );
  }

  try {
    const sanitizedPayload = stripShareToken({
      ...(input.payload as Record<string, unknown>),
      jobId: reserved.job.jobId,
    }) as AiJobPayloadByType[TTaskType];

    const dispatched = await dispatcher.enqueueJob({
      jobId: reserved.job.jobId,
      taskType: input.taskType,
      idempotencyKey: reserved.job.idempotencyKey,
      ownerId,
      isPremium: reserved.effectiveIsPremium,
      payload: sanitizedPayload,
    });

    const updatedJob =
      (await service.attachDispatchMetadata(reserved.job.jobId, {
        executionMode: dispatched.mode,
        triggerRunId: dispatched.runId,
        queueName: dispatched.queueName,
      })) ?? {
        ...reserved.job,
        executionMode: dispatched.mode,
        triggerRunId: dispatched.runId,
        queueName: dispatched.queueName,
      };

    trackAttributionMilestoneSafely(input.scope.actorUserId, 'first_ai');

    return input.context.json(
      {
        accepted: true,
        deduplicated: false,
        job: serializeAiJobPublicSummary(updatedJob, {
          publicAccessToken: dispatched.publicAccessToken,
        }),
      },
      202,
    );
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Failed to enqueue AI job';
    logger.error({ err: error, jobId: reserved.job.jobId, taskType: input.taskType }, 'AI job dispatch failed');
    Sentry.captureException(error);
    await service.refundJobOnce(reserved.job.jobId, {
      errorCode: 'dispatch_failed',
      errorMessage,
    });
    return input.context.json(
      {
        error: 'Failed to enqueue AI job',
        code: 'dispatch_failed',
      },
      502,
    );
  }
}

function readRequestedOwnerId(context: Context, body?: Record<string, unknown>): string | undefined {
  const fromBody =
    typeof body?.boardOwnerId === 'string'
      ? body.boardOwnerId.trim()
      : typeof body?.ownerId === 'string'
        ? body.ownerId.trim()
        : '';
  if (fromBody) return fromBody;
  const fromQuery = (context.req.query('owner') ?? context.req.query('boardOwnerId') ?? '').trim();
  if (fromQuery) return fromQuery;
  const fromHeader = (context.req.header('x-board-owner-id') ?? '').trim();
  return fromHeader || undefined;
}

function readShareToken(context: Context, body?: Record<string, unknown>): string | undefined {
  const fromBody = typeof body?.shareToken === 'string' ? body.shareToken.trim() : '';
  if (fromBody) return fromBody;
  const fromQuery = (context.req.query('share') ?? context.req.query('shareToken') ?? '').trim();
  if (fromQuery) return fromQuery;
  const fromHeader = (context.req.header('x-share-token') ?? '').trim();
  return fromHeader || undefined;
}

function buildAiJobBoardRlsCtx(
  scope: AuthScope,
  access: Extract<ResolveBoardAccessResult, { ok: true }>,
  shareToken?: string,
): DbRlsContext {
  if (scope.authType === 'api_token') {
    return {
      ownerId: access.boardOwnerId,
      actorUserId: scope.actorUserId,
      systemBypass: true,
    };
  }
  return buildRlsContextFromAuth(scope, {
    ownerId: access.boardOwnerId,
    orgRole: access.role,
    shareToken,
  });
}

function buildAiJobOwnerRlsCtx(scope: AuthScope, effectiveRole?: BoardRole): DbRlsContext {
  if (scope.authType === 'api_token') {
    return {
      ownerId: scope.dataOwnerId,
      actorUserId: scope.actorUserId,
      systemBypass: true,
    };
  }
  return buildRlsContextFromAuth(scope, {
    ownerId: scope.dataOwnerId,
    ...(scope.orgId ? { orgRole: effectiveRole ?? resolveScopeDefaultBoardRole(scope) } : {}),
  });
}

export function createAiJobsRoutes(deps: AiJobsRoutesDeps = {}) {
  const service = deps.aiJobService ?? defaultAiJobService;
  const dispatcher = deps.jobDispatcher ?? defaultJobDispatcher;
  const draftService = deps.draftService ?? defaultBoardDraftService;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const findDefaultRole =
    deps.findWorkspaceDefaultMemberRole ??
    (deps.resolveAccess
      ? async () => 'editor' as BoardRole
      : defaultBoardAccessService.repo.findWorkspaceDefaultMemberRole);
  const staleThresholdMs = deps.staleThresholdMs ?? DEFAULT_STALE_JOB_THRESHOLD_MS;
  const recentCompletedWindowMs =
    deps.recentCompletedWindowMs ?? DEFAULT_RECENT_COMPLETED_WINDOW_MS;
  const getNow = deps.now ?? (() => new Date());

  const resolveWorkspaceEffectiveRole = async (scope: AuthScope): Promise<BoardRole> => {
    if (!scope.orgId) {
      return resolveScopeDefaultBoardRole(scope, 'owner');
    }
    if (
      scope.authType !== 'api_token' &&
      (scope.orgRole === 'org:admin' || scope.orgRole === 'admin')
    ) {
      return 'owner';
    }
    const defaultMemberRole = await findDefaultRole(scope.dataOwnerId, scope.workspaceId);
    return resolveScopeDefaultBoardRole(scope, defaultMemberRole);
  };

  const router = new Hono();

  const healAndSerializeJob = async (job: AiJobRecord): Promise<AiJobPublicSummary> => {
    let current = job;
    const nowMs = getNow().getTime();

    // Stale-job self-healing (`AC-DW-03`): if a trigger job has been stuck in queued/running
    // beyond the stale threshold, check Trigger.dev run state and refund idempotently if terminal failed.
    if (
      current.executionMode === 'trigger' &&
      current.triggerRunId &&
      (current.status === 'queued' || current.status === 'running') &&
      nowMs - current.updatedAt.getTime() > staleThresholdMs
    ) {
      try {
        const runStatus = await dispatcher.getRunStatus(current.triggerRunId);
        if (runStatus?.isTerminal) {
          const upperStatus = runStatus.status.toUpperCase();
          if (TERMINAL_FAILED_RUN_STATUSES.has(upperStatus) || upperStatus !== 'COMPLETED') {
            const isCanceled = upperStatus === 'CANCELED';
            const refunded = await service.refundJobOnce(current.jobId, {
              errorCode: isCanceled ? 'run_canceled' : 'stale_run_failed',
              errorMessage:
                runStatus.error || `Trigger run terminated with status ${runStatus.status}`,
              targetStatus: isCanceled ? 'canceled' : 'refunded',
            });
            if (refunded.job) {
              current = refunded.job;
            }
          }
        }
      } catch (err) {
        logger.warn(
          { err, jobId: current.jobId, triggerRunId: current.triggerRunId },
          'Failed to reconcile stale Trigger run status',
        );
      }
    }

    let publicAccessToken: string | null = null;
    if (
      current.executionMode === 'trigger' &&
      current.triggerRunId &&
      isActiveAiJobStatus(current.status)
    ) {
      publicAccessToken = await dispatcher
        .createReadToken(current.triggerRunId, DEFAULT_PUBLIC_TOKEN_TTL)
        .catch((err) => {
          logger.warn(
            { err, jobId: current.jobId, triggerRunId: current.triggerRunId },
            'Failed to mint single-run public access token',
          );
          return null;
        });
    }

    return serializeAiJobPublicSummary(current, { publicAccessToken });
  };

  // GET /boards/:boardId/ai-jobs?status=active
  router.get('/boards/:boardId/ai-jobs', async (context) => {
    try {
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget ? context.req.query('workspaceId') : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      if (
        auth.scope.authType === 'api_token' &&
        requestedOwnerId &&
        requestedOwnerId !== auth.scope.dataOwnerId
      ) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId:
          auth.scope.authType === 'api_token' ? auth.scope.dataOwnerId : requestedOwnerId,
        shareToken: auth.scope.authType === 'api_token' ? undefined : shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'view')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }
      if (auth.scope.authType === 'api_token' && access.boardOwnerId !== auth.scope.dataOwnerId) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const rlsCtx = buildAiJobBoardRlsCtx(auth.scope, access, shareToken);
      const rows = await service.listActiveJobsForBoard(
        access.boardOwnerId,
        boardId,
        rlsCtx,
        { recentCompletedWindowMs },
      );

      const jobs = await Promise.all(rows.map((row) => healAndSerializeJob(row)));
      return context.json({ jobs });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load board AI jobs' }, 500);
    }
  });

  // GET /ai-jobs?status=active
  router.get('/ai-jobs', async (context) => {
    try {
      const auth = await authenticate(
        context.req.header('authorization'),
        context.req.query('workspaceId'),
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const effectiveRole = auth.scope.orgId
        ? await resolveWorkspaceEffectiveRole(auth.scope)
        : undefined;
      const rlsCtx = buildAiJobOwnerRlsCtx(auth.scope, effectiveRole);
      let rows = await service.listActiveJobsForOwner(auth.scope.dataOwnerId, rlsCtx, {
        recentCompletedWindowMs,
      });

      const taskTypeFilter = context.req.query('taskType')?.trim();
      if (taskTypeFilter && isAiJobTaskType(taskTypeFilter)) {
        rows = rows.filter((row) => row.taskType === taskTypeFilter);
      }

      const scopeFilter = context.req.query('scope')?.trim();
      if (scopeFilter === 'workspace' || context.req.query('boardId') === 'null') {
        rows = rows.filter((row) => row.boardId === null);
      }

      const jobs = await Promise.all(rows.map((row) => healAndSerializeJob(row)));
      return context.json({ jobs });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load AI jobs' }, 500);
    }
  });

  // GET /ai-jobs/:jobId
  router.get('/ai-jobs/:jobId', async (context) => {
    try {
      const shareToken = readShareToken(context);
      const auth = await authenticate(
        context.req.header('authorization'),
        context.req.query('workspaceId'),
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const jobId = (context.req.param('jobId') ?? '').trim();
      if (!jobId) {
        return context.json({ error: 'Job ID is required' }, 400);
      }

      const job = await service.getJobById(jobId);
      if (!job) {
        return context.json({ error: 'Job not found' }, 404);
      }

      let authorized = job.ownerId === auth.scope.dataOwnerId;
      if (!authorized && job.boardId && job.boardOwnerId) {
        if (auth.scope.authType !== 'api_token' || job.boardOwnerId === auth.scope.dataOwnerId) {
          const access = await resolveAccess({
            boardId: job.boardId,
            actor: auth.scope,
            requestedOwnerId: job.boardOwnerId,
            shareToken: auth.scope.authType === 'api_token' ? undefined : shareToken,
          });
          if (access.ok && canPerformBoardAction(access.role, 'view')) {
            authorized = true;
          }
        }
      }

      if (!authorized) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const summary = await healAndSerializeJob(job);
      return context.json({ job: summary });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load AI job' }, 500);
    }
  });

  // POST /ai-jobs/:jobId/cancel
  router.post('/ai-jobs/:jobId/cancel', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as Record<string, unknown>;
      const shareToken = readShareToken(context, body);

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : context.req.query('workspaceId'),
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const jobId = (context.req.param('jobId') ?? '').trim();
      if (!jobId) {
        return context.json({ error: 'Job ID is required' }, 400);
      }

      const job = await service.getJobById(jobId);
      if (!job) {
        return context.json({ error: 'Job not found' }, 404);
      }

      let canCancel = false;
      if (job.userId === auth.scope.actorUserId && job.ownerId === auth.scope.dataOwnerId) {
        canCancel = true;
      } else if (job.boardId && job.boardOwnerId) {
        if (auth.scope.authType !== 'api_token' || job.boardOwnerId === auth.scope.dataOwnerId) {
          const access = await resolveAccess({
            boardId: job.boardId,
            actor: auth.scope,
            requestedOwnerId: job.boardOwnerId,
            shareToken: auth.scope.authType === 'api_token' ? undefined : shareToken,
          });
          if (access.ok && canPerformBoardAction(access.role, 'edit')) {
            canCancel = true;
          }
        }
      } else if (job.ownerId === auth.scope.dataOwnerId) {
        const effectiveRole = await resolveWorkspaceEffectiveRole(auth.scope);
        canCancel = canEditBoard(effectiveRole);
      }

      if (!canCancel) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const cancelResult = await withAiJobLock(jobId, async () => {
        const currentJob = (await service.getJobById(jobId)) ?? job;
        const previousStatus = currentJob.status;

        if (currentJob.triggerRunId) {
          await dispatcher.cancelRun(currentJob.triggerRunId).catch((err) => {
            logger.warn(
              { err, jobId, triggerRunId: currentJob.triggerRunId },
              'Failed to cancel Trigger run (may already be terminal)',
            );
          });
        }

        if (currentJob.waitpointTokenId) {
          await dispatcher
            .resumeWaitpoint(currentJob.waitpointTokenId, {
              action: 'discarded',
              actorUserId: auth.scope.actorUserId,
            })
            .catch((err) => {
              logger.warn({ err, jobId }, 'Failed to close waitpoint during job cancel');
            });
        }

        const refunded = await service.refundJobOnce(jobId, {
          errorCode: 'user_canceled',
          errorMessage: 'Canceled by user',
          targetStatus: 'canceled',
        });

        const finalJob = refunded.job ?? currentJob;
        const draftBoardOwnerId = finalJob.boardOwnerId ?? finalJob.ownerId;

        if (finalJob.draftId && finalJob.boardId && draftBoardOwnerId) {
          if (previousStatus === 'waiting_review') {
            // User canceled a job parked in review -> discard the draft and notify peers (no credit refund).
            const discarded = await draftService
              .discardDraft(draftBoardOwnerId, finalJob.boardId, finalJob.draftId)
              .catch(() => null);
            if (discarded?.ok) {
              roomManager.broadcastDraftEvent(draftBoardOwnerId, finalJob.boardId, {
                action: 'discarded',
                draft: discarded.summary,
                activeDraftCount: discarded.activeDraftCount,
              });
            }
          } else if (previousStatus === 'running') {
            // User canceled an in-flight revision (Round 1/2) -> preserve Round 0's intact paid draft!
            const linkedDraft = await draftService
              .getDraft(draftBoardOwnerId, finalJob.boardId, finalJob.draftId)
              .catch(() => null);
            if (
              linkedDraft &&
              (linkedDraft.status === 'changes_requested' || linkedDraft.status === 'editing')
            ) {
              const restored = await draftService
                .updateDraft(draftBoardOwnerId, finalJob.boardId, finalJob.draftId, {
                  status: 'ready_for_review',
                })
                .catch(() => null);
              if (restored?.ok) {
                roomManager.broadcastDraftEvent(draftBoardOwnerId, finalJob.boardId, {
                  action: 'ready_for_review',
                  draft: restored.summary,
                  activeDraftCount: restored.activeDraftCount,
                });
              }
            }
          }
        }

        return {
          refunded: refunded.refunded,
          finalJob,
        };
      });

      return context.json({
        ok: true,
        refunded: cancelResult.refunded,
        job: serializeAiJobPublicSummary(cancelResult.finalJob, { publicAccessToken: null }),
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to cancel AI job' }, 500);
    }
  });

  return router;
}

export const aiJobsRoutes = createAiJobsRoutes();
