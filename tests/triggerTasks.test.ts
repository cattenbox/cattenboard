import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AbortTaskRunError } from '@trigger.dev/sdk';
import { LocalAsyncJobDispatcher } from '../server/jobs/dispatcher';
import {
  registerAllLocalJobRunners,
  type LocalRunnerInternalApi,
} from '../server/jobs/localRunners';
import type {
  AiJobMetadataProgress,
  AiJobTaskType,
  InternalJobCommitRequest,
  InternalJobCommitResponse,
  InternalJobContextResponse,
  InternalJobFailRequest,
  InternalJobFailResponse,
} from '../shared/aiJobs';
import triggerConfig from '../trigger.config';
import {
  aiImageQueue,
  AI_QUEUE_CONCURRENCY_LIMITS,
  ALL_TRIGGER_TASKS,
  LLM_COMPLETE_TASK_CONFIG,
  LLM_QUEUE_CONCURRENCY_LIMITS,
  llmFreeQueue,
  llmPremiumQueue,
  TOTAL_AI_QUEUE_CONCURRENCY,
  TRIGGER_TASK_GUARDRAILS,
} from '../trigger/index';
import {
  createInternalApiClient,
  signInternalRequest,
} from '../trigger/lib/internalApi';
import {
  callAiGatewayChat,
  callAiGatewayImage,
  normalizeImageUrlToDataUrl,
  AiGatewayRetryableError,
  validatePublicHttpsImageUrl,
  type AiGatewayChatRequest,
  type AiGatewayChatResult,
} from '../trigger/lib/aiGatewayClient';
import {
  createTriggerWorkflowRuntime,
  executeArticleSelectionToDiagramWorkflow,
  executeBoardAiClusterWorkflow,
  executeBoardAiGenerateWorkflow,
  executeBoardAiSynthesizeArticleWorkflow,
  type WorkflowRuntime,
} from '../trigger/lib/workflowCore';
import {
  runLlmCompleteSubtask,
  runLlmGenerateImageSubtask,
} from '../trigger/tasks/llmSubtasks';

const VALID_FLOWCHART_JSON = JSON.stringify({
  name: 'Orders Architecture',
  type: 'flowchart',
  nodes: [
    { id: 'client', title: 'Web Client', description: 'SPA browser UI', kind: 'client' },
    { id: 'api', title: 'API Gateway', description: 'Auth and routing', kind: 'gateway' },
    { id: 'orders', title: 'Orders Service', description: 'Handles checkout', kind: 'service' },
    { id: 'db', title: 'Primary DB', description: 'Stores orders', kind: 'database' },
  ],
  edges: [
    { from: 'client', to: 'api', label: 'HTTPS' },
    { from: 'api', to: 'orders', label: 'gRPC' },
    { from: 'orders', to: 'db', label: 'SQL' },
  ],
});

const REVISED_FLOWCHART_JSON = JSON.stringify({
  name: 'Orders Read/Write Split',
  type: 'flowchart',
  nodes: [
    { id: 'client', title: 'Web Client', description: 'SPA browser UI', kind: 'client' },
    { id: 'api', title: 'API Gateway', description: 'Auth and routing', kind: 'gateway' },
    { id: 'writer', title: 'Primary DB (Write)', description: 'Transactional writes', kind: 'database' },
    { id: 'reader', title: 'Read Replica', description: 'Read-only queries', kind: 'database' },
  ],
  edges: [
    { from: 'client', to: 'api', label: 'HTTPS' },
    { from: 'api', to: 'writer', label: 'Write' },
    { from: 'api', to: 'reader', label: 'Read' },
    { from: 'writer', to: 'reader', label: 'Async replication' },
  ],
});

function createBaseContext(
  overrides: Partial<InternalJobContextResponse> = {},
): InternalJobContextResponse {
  return {
    jobId: 'job_test_default',
    taskType: 'board-ai-generate',
    status: 'running',
    ownerId: 'org_test',
    userId: 'user_test',
    boardOwnerId: 'org_test',
    boardId: 'board_1',
    workspaceId: 'default',
    projectId: 'default',
    revisionCount: 0,
    maxRevisions: 2,
    draftId: null,
    preferDraft: true,
    activeHumanPeers: 2,
    boardName: 'Main Architecture',
    baseShapes: [],
    agentPrompt: null,
    stepArtifacts: null,
    presignedAssetUpload: null,
    ...overrides,
  };
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for async test condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('AC-DW-01: Step checkpoint prevents OpenRouter re-burn on Step 3 retry', () => {
  test('a retry after completion returns the recorded result without running the model or opening a waitpoint', async () => {
    const resultRef = { committedMode: 'draft', draftId: 'draft-1', reviewOutcome: 'merged' };
    const context = createBaseContext({ status: 'completed', draftId: 'draft-1', revisionCount: 1 });
    const progress: string[] = [];
    const unexpected = async (): Promise<never> => { throw new Error('Unexpected work on a finished job'); };
    const result = await executeBoardAiGenerateWorkflow({
      jobId: context.jobId, ownerId: context.ownerId, userId: context.userId,
      workspaceId: 'default', projectId: 'default', boardId: 'board_1', prompt: 'Orders',
    }, {
      fetchJobContext: async () => ({ ...context, job: { resultRef } }),
      updateProgress: async event => { progress.push(event.status); },
      commitJobResult: unexpected, callLlmComplete: unexpected,
      callLlmGenerateImage: unexpected, createWaitpointToken: unexpected,
    });
    expect(result.status).toBe('completed');
    expect(result.roundsExecuted).toBe(2);
    expect(result.resultRef).toEqual(resultRef);
    expect(progress).not.toContain('running');
  });

  test('a retry at review waits on the same key and generates only the requested revision', async () => {
    const context = createBaseContext({ status: 'waiting_review', draftId: 'draft-1' });
    const keys: string[] = [];
    const generated: number[] = [];
    const commits: number[] = [];
    const result = await executeBoardAiGenerateWorkflow({
      jobId: context.jobId, ownerId: context.ownerId, userId: context.userId,
      workspaceId: 'default', projectId: 'default', boardId: 'board_1', prompt: 'Orders',
    }, {
      fetchJobContext: async () => ({
        ...context, job: { revisionCount: 0, resultRef: { committedMode: 'draft' } },
      }),
      createWaitpointToken: async ({ idempotencyKey }) => {
        keys.push(idempotencyKey);
        const first = keys.length === 1;
        return {
          tokenId: idempotencyKey,
          waitForDecision: async () => first
            ? { ok: true, output: { action: 'revise', reviewNote: 'Add a reader', actorUserId: context.userId } }
            : { ok: true, output: { action: 'merged', actorUserId: context.userId } },
        };
      },
      callLlmComplete: async params => {
        generated.push(params.round);
        if (params.round === 1) expect(JSON.stringify(params.messages)).toContain('Add a reader');
        return { content: REVISED_FLOWCHART_JSON, model: 'test' };
      },
      callLlmGenerateImage: async () => { throw new Error('unused'); },
      commitJobResult: async (_jobId, body) => {
        commits.push(body.round);
        return { ok: true, status: 'waiting_review', committedMode: 'draft', draftId: context.draftId };
      },
    });
    expect(keys).toEqual([`review:${context.jobId}:r0`, `review:${context.jobId}:r1`]);
    expect(generated).toEqual([1]);
    expect(commits).toEqual([1]);
    expect(result.reviewOutcome).toBe('merged');
  });

  test('cancellation during generation stops before the commit callback', async () => {
    const context = createBaseContext({ preferDraft: false });
    let canceled = false;
    let commits = 0;
    const execution = executeBoardAiGenerateWorkflow({
      jobId: context.jobId, ownerId: context.ownerId, userId: context.userId,
      workspaceId: 'default', projectId: 'default', boardId: 'board_1', prompt: 'Orders',
    }, {
      fetchJobContext: async () => context,
      isCanceled: () => canceled,
      createWaitpointToken: async () => ({
        tokenId: 'unused',
        waitForDecision: async () => { throw new Error('unused'); },
      }),
      callLlmComplete: async () => {
        canceled = true;
        return { content: VALID_FLOWCHART_JSON, model: 'test' };
      },
      commitJobResult: async () => {
        commits++;
        return { ok: true, status: 'completed', committedMode: 'direct' };
      },
      callLlmGenerateImage: async () => { throw new Error('unused'); },
    });
    await expect(execution).rejects.toBeInstanceOf(AbortTaskRunError);
    expect(commits).toBe(0);
  });

  test('retries transient 503 commit failure in board-ai-generate without calling OpenRouter twice and repairs overlapping shapes', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });

    let openRouterCalls = 0;
    const commitAttempts: InternalJobCommitRequest[] = [];
    const failureReports: InternalJobFailRequest[] = [];
    const progressEvents: AiJobMetadataProgress[] = [];

    // Seed two deliberately overlapping base shapes so autoFixBoardLayout must repair them.
    const overlappingBaseShapes: Record<string, unknown>[] = [
      { id: 'existing-1', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, text: 'Service A' },
      { id: 'existing-2', type: 'rectangle', x: 120, y: 120, width: 200, height: 100, text: 'Service B' },
    ];

    const api: LocalRunnerInternalApi = {
      fetchJobContext: async (jobId) =>
        createBaseContext({
          jobId,
          baseShapes: overlappingBaseShapes,
        }),
      commitJobResult: async (_jobId, body) => {
        commitAttempts.push(body);
        if (commitAttempts.length === 1) {
          throw new Error('Internal API POST /commit failed (503): Service Unavailable');
        }
        return {
          ok: true,
          committedMode: 'draft',
          status: 'waiting_review',
          draftId: 'draft_ac01',
          activeDraftCount: 1,
        } satisfies InternalJobCommitResponse;
      },
      reportJobFailure: async (_jobId, body) => {
        failureReports.push(body);
        return { ok: true, refunded: true, status: 'refunded' } satisfies InternalJobFailResponse;
      },
      updateJobProgress: async (_jobId, progress) => {
        progressEvents.push(progress);
      },
    };

    registerAllLocalJobRunners({
      dispatcher,
      api,
      retryBaseDelayMs: 1,
      callAiGatewayChat: async (_req: AiGatewayChatRequest): Promise<AiGatewayChatResult> => {
        openRouterCalls += 1;
        return {
          content: VALID_FLOWCHART_JSON,
          model: 'google/gemini-2.5-flash',
        };
      },
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_ac01',
      taskType: 'board-ai-generate',
      idempotencyKey: 'idem-ac01',
      ownerId: 'org_test',
      isPremium: true,
      payload: {
        jobId: 'job_ac01',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        preferDraft: true,
        prompt: 'Design an order checkout microservice flowchart',
      },
    });

    // Wait for commit attempt #2 (after transient 503 retry) to park at waitpoint
    await waitForCondition(() => commitAttempts.length === 2);
    const waitingStatus = await dispatcher.getRunStatus(enqueued.runId!);
    expect(waitingStatus?.status).toBe('WAITING');

    // Complete waitpoint as merged so the run terminates cleanly
    const waitpointTokenId = commitAttempts[1].waitpointTokenId;
    expect(waitpointTokenId).toBeTruthy();
    // Both commit attempts reused the same idempotent commitKey and waitpointTokenId
    expect(commitAttempts[0].commitKey).toBe('commit:job_ac01:r0');
    expect(commitAttempts[1].commitKey).toBe('commit:job_ac01:r0');
    expect(commitAttempts[1].waitpointTokenId).toBe(commitAttempts[0].waitpointTokenId);

    await dispatcher.resumeWaitpoint(waitpointTokenId!, {
      action: 'merged',
      actorUserId: 'user_test',
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });

    // AC-DW-01 core invariant: OpenRouter called EXACTLY ONCE despite Step 3 retry!
    expect(openRouterCalls).toBe(1);
    expect(failureReports).toHaveLength(0);

    // Layout auto-fix repaired the overlapping nodes before committing the Draft
    const committedReport = commitAttempts[1].layoutReport;
    expect(committedReport).toBeTruthy();
    expect(committedReport!.countsByCode.node_overlap).toBe(0);
    expect(committedReport!.issueCount).toBe(0);
    expect(Array.isArray(commitAttempts[1].payload.shapes)).toBe(true);
    expect(progressEvents.some((p) => p.stepCode === 'waiting_review')).toBe(true);
    expect(progressEvents[progressEvents.length - 1]?.stepCode).toBe('completed');
  });

  test('reuses persisted checkpoint from ai_jobs.stepArtifacts when recovering across restarts', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    let openRouterCalls = 0;
    const commits: InternalJobCommitRequest[] = [];

    const api: LocalRunnerInternalApi = {
      fetchJobContext: async (jobId) =>
        createBaseContext({
          jobId,
          boardId: null,
          boardOwnerId: null,
          preferDraft: false,
          stepArtifacts: {
            [`checkpoint:llm:${jobId}:r0`]: {
              content: VALID_FLOWCHART_JSON,
              model: 'google/gemini-2.5-flash',
            },
          },
        }),
      commitJobResult: async (_jobId, body) => {
        commits.push(body);
        return {
          ok: true,
          committedMode: 'new_board',
          status: 'completed',
        };
      },
      reportJobFailure: async () => ({ ok: true, refunded: false, status: 'failed' }),
    };

    registerAllLocalJobRunners({
      dispatcher,
      api,
      retryBaseDelayMs: 1,
      callAiGatewayChat: async () => {
        openRouterCalls += 1;
        return { content: VALID_FLOWCHART_JSON, model: 'google/gemini-2.5-flash' };
      },
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_ac01_persisted',
      taskType: 'board-ai-generate',
      idempotencyKey: 'idem-ac01-persisted',
      ownerId: 'org_test',
      isPremium: false,
      payload: {
        jobId: 'job_ac01_persisted',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'Orders architecture',
      },
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(openRouterCalls).toBe(0);
    expect(commits).toHaveLength(1);
    expect(commits[0].waitpointTokenId).toBeNull();
  });
});

describe('AC-DW-02 & AC-DW-03: 429 retry backoff vs non-retryable 4xx AbortTaskRunError', () => {
  test('recovers automatically when OpenRouter returns 429 twice then 200 on attempt 3', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    let fetchAttempts = 0;
    const commits: InternalJobCommitRequest[] = [];
    const failureReports: InternalJobFailRequest[] = [];

    const mockFetch = (async () => {
      fetchAttempts += 1;
      if (fetchAttempts <= 2) {
        return new Response(JSON.stringify({ error: 'rate_limit_exceeded' }), {
          status: 429,
          headers: { 'Retry-After': '0' },
        });
      }
      return new Response(
        JSON.stringify({
          model: 'google/gemini-2.5-flash',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Durable Worker Guide',
                  excerpt: 'How retries work safely.',
                  content: '## Retries\n\nExponential backoff handles 429 cleanly.',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const api: LocalRunnerInternalApi = {
      fetchJobContext: async (jobId) =>
        createBaseContext({
          jobId,
          taskType: 'article-generate-document',
          boardId: null,
          boardOwnerId: null,
        }),
      commitJobResult: async (_jobId, body) => {
        commits.push(body);
        return { ok: true, committedMode: 'article', status: 'completed' };
      },
      reportJobFailure: async (_jobId, body) => {
        failureReports.push(body);
        return { ok: true, refunded: true, status: 'refunded' };
      },
    };

    registerAllLocalJobRunners({
      dispatcher,
      api,
      retryBaseDelayMs: 1,
      callAiGatewayChat: (req) =>
        callAiGatewayChat({
          ...req,
          baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
          token: 'nt_test_key',
          fetchImpl: mockFetch,
        }),
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_ac02_429',
      taskType: 'article-generate-document',
      idempotencyKey: 'idem-ac02-429',
      ownerId: 'user_free',
      isPremium: false,
      payload: {
        jobId: 'job_ac02_429',
        ownerId: 'user_free',
        userId: 'user_free',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'Write a guide on durable retry backoff',
      },
    });

    const status = await dispatcher.waitForRun(enqueued.runId!);
    expect(status).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(fetchAttempts).toBe(3);
    expect(commits).toHaveLength(1);
    expect(failureReports).toHaveLength(0);
  });

  test('throws AbortTaskRunError immediately on 400/401/422 and triggers single refund without retrying', async () => {
    for (const statusCode of [400, 401, 403, 422]) {
      await expect(
        runLlmCompleteSubtask(
          {
            jobId: `job_abort_${statusCode}`,
            round: 0,
            messages: [{ role: 'user', content: 'hello' }],
          },
          {
            callChat: (req) =>
              callAiGatewayChat({
                ...req,
                baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
                token: 'nt_test_key',
                fetchImpl: (async () =>
                  new Response(`client error ${statusCode}`, { status: statusCode })) as typeof fetch,
              }),
          },
        ),
      ).rejects.toBeInstanceOf(AbortTaskRunError);
    }

    // Also verify 429 throws AiGatewayRetryableError directly from subtask runner
    await expect(
      runLlmCompleteSubtask(
        {
          jobId: 'job_429_direct',
          round: 0,
          messages: [{ role: 'user', content: 'hello' }],
        },
        {
          callChat: (req) =>
            callAiGatewayChat({
              ...req,
              baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
              token: 'nt_test_key',
              fetchImpl: (async () =>
                new Response('too many requests', {
                  status: 429,
                  headers: { 'Retry-After': '2' },
                })) as typeof fetch,
            }),
        },
      ),
    ).rejects.toBeInstanceOf(AiGatewayRetryableError);

    // End-to-end through localRunners: 401 aborts on attempt 1 and reports failure once
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    let fetchAttempts = 0;
    const failureReports: InternalJobFailRequest[] = [];

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 1,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'article-generate-document',
            boardId: null,
            boardOwnerId: null,
          }),
        commitJobResult: async () => ({
          ok: true,
          committedMode: 'article',
          status: 'completed',
        }),
        reportJobFailure: async (_jobId, body) => {
          failureReports.push(body);
          return { ok: true, refunded: true, status: 'refunded' };
        },
      },
      callAiGatewayChat: (req) =>
        callAiGatewayChat({
          ...req,
          baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
          token: 'nt_test_bad_key',
          fetchImpl: (async () => {
            fetchAttempts += 1;
            return new Response('Unauthorized', { status: 401 });
          }) as typeof fetch,
        }),
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_ac02_401',
      taskType: 'article-generate-document',
      idempotencyKey: 'idem-ac02-401',
      ownerId: 'user_free',
      isPremium: false,
      payload: {
        jobId: 'job_ac02_401',
        ownerId: 'user_free',
        userId: 'user_free',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'Write something',
      },
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus?.status).toBe('FAILED');
    expect(fetchAttempts).toBe(1);
    expect(failureReports).toHaveLength(1);
    expect(failureReports[0].targetStatus).toBe('refunded');
    expect(failureReports[0].errorCode).toBe('non_retryable_error');
  });

  test('exhausting 3 retries on persistent 429 fails without multiplying retries 3x3 and refunds once', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    let fetchAttempts = 0;
    const failureReports: InternalJobFailRequest[] = [];

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 1,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'article-generate-document',
            boardId: null,
            boardOwnerId: null,
          }),
        commitJobResult: async () => ({
          ok: true,
          committedMode: 'article',
          status: 'completed',
        }),
        reportJobFailure: async (_jobId, body) => {
          failureReports.push(body);
          return { ok: true, refunded: true, status: 'refunded' };
        },
      },
      callAiGatewayChat: (req) =>
        callAiGatewayChat({
          ...req,
          baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
          token: 'nt_test_key',
          fetchImpl: (async () => {
            fetchAttempts += 1;
            return new Response('Rate limited', { status: 429 });
          }) as typeof fetch,
        }),
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_ac02_exhaust',
      taskType: 'article-generate-document',
      idempotencyKey: 'idem-ac02-exhaust',
      ownerId: 'user_free',
      isPremium: false,
      payload: {
        jobId: 'job_ac02_exhaust',
        ownerId: 'user_free',
        userId: 'user_free',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'Exhaust retries',
      },
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus?.status).toBe('FAILED');
    expect(fetchAttempts).toBe(3);
    expect(failureReports).toHaveLength(1);
    expect(failureReports[0].targetStatus).toBe('refunded');
  });
});

describe('AC-DW-05: Waitpoint human revision loop & lifecycle', () => {
  test('Round 0 Draft -> revise with reviewNote -> Round 1 updates same draftId -> merged exits cleanly', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    const llmRequests: AiGatewayChatRequest[] = [];
    const commits: InternalJobCommitRequest[] = [];
    const progressCodes: string[] = [];

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 1,
      api: {
        fetchJobContext: async (jobId) => createBaseContext({ jobId, maxRevisions: 2 }),
        commitJobResult: async (_jobId, body) => {
          commits.push(body);
          return {
            ok: true,
            committedMode: 'draft',
            status: 'waiting_review',
            draftId: body.draftId || 'draft_wp_same_id',
            activeDraftCount: 1,
          };
        },
        reportJobFailure: async () => ({ ok: true, refunded: false, status: 'failed' }),
        updateJobProgress: async (_jobId, progress) => {
          progressCodes.push(progress.stepCode);
        },
      },
      callAiGatewayChat: async (req) => {
        llmRequests.push(req);
        return {
          content: llmRequests.length === 1 ? VALID_FLOWCHART_JSON : REVISED_FLOWCHART_JSON,
          model: 'google/gemini-2.5-flash',
        };
      },
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_ac05_wp',
      taskType: 'board-ai-generate',
      idempotencyKey: 'idem-ac05-wp',
      ownerId: 'org_test',
      isPremium: true,
      payload: {
        jobId: 'job_ac05_wp',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        preferDraft: true,
        language: 'zh',
        prompt: '设计订单服务架构图',
      },
    });

    // Wait for Round 0 commit & Waitpoint park
    await waitForCondition(() => commits.length === 1);
    expect(commits[0].commitKey).toBe('commit:job_ac05_wp:r0');
    expect(commits[0].round).toBe(0);
    expect(commits[0].draftId).toBeNull();
    expect(commits[0].waitpointTokenId).toBeTruthy();

    // Human rejects with reviewNote -> wakes Round 1
    await dispatcher.resumeWaitpoint(commits[0].waitpointTokenId!, {
      action: 'revise',
      reviewNote: '拆分为读写分离架构',
      actorUserId: 'reviewer_1',
    });

    // Wait for Round 1 commit on the SAME draftId
    await waitForCondition(() => commits.length === 2);
    expect(commits[1].commitKey).toBe('commit:job_ac05_wp:r1');
    expect(commits[1].round).toBe(1);
    expect(commits[1].draftId).toBe('draft_wp_same_id');
    expect(commits[1].waitpointTokenId).toBeTruthy();
    expect(commits[1].waitpointTokenId).not.toBe(commits[0].waitpointTokenId);

    // Round 1 LLM call carried both original context and human reviewNote
    expect(llmRequests).toHaveLength(2);
    const round1UserMessage = llmRequests[1].messages.find((m) => m.role === 'user')?.content ?? '';
    expect(round1UserMessage).toContain('拆分为读写分离架构');
    expect(round1UserMessage).toContain('Orders Architecture');

    // Human merges Draft -> exits cleanly
    await dispatcher.resumeWaitpoint(commits[1].waitpointTokenId!, {
      action: 'merged',
      actorUserId: 'reviewer_1',
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(progressCodes).toContain('waiting_review');
    expect(progressCodes).toContain('revising');
    expect(progressCodes[progressCodes.length - 1]).toBe('completed');
  });

  test('enforces maxRevisions cap and handles waitpoint timeout cleanly', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    const commits: InternalJobCommitRequest[] = [];
    let llmCalls = 0;

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 1,
      waitpointTimeoutMs: 40,
      api: {
        fetchJobContext: async (jobId) => createBaseContext({ jobId, maxRevisions: 0 }),
        commitJobResult: async (_jobId, body) => {
          commits.push(body);
          return {
            ok: true,
            committedMode: 'draft',
            status: body.reviewOutcome ? 'completed' : 'waiting_review',
            draftId: body.draftId || 'draft_timeout_1',
          };
        },
        reportJobFailure: async () => ({ ok: true, refunded: false, status: 'failed' }),
      },
      callAiGatewayChat: async () => {
        llmCalls += 1;
        return { content: VALID_FLOWCHART_JSON, model: 'google/gemini-2.5-flash' };
      },
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_ac05_timeout',
      taskType: 'board-ai-generate',
      idempotencyKey: 'idem-ac05-timeout',
      ownerId: 'org_test',
      isPremium: false,
      payload: {
        jobId: 'job_ac05_timeout',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        preferDraft: true,
        prompt: 'Simple architecture',
      },
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(llmCalls).toBe(1);
    expect(commits.some((c) => c.reviewOutcome === 'waitpoint_expired')).toBe(true);
  });
});

describe('AC-DW-09: All 6 Durable Tasks end-to-end local parity', () => {
  test('board-ai-cluster builds cluster frames, runs layout auto-fix, and supports direct commit', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    const commits: InternalJobCommitRequest[] = [];

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 1,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'board-ai-cluster',
            preferDraft: false,
            baseShapes: [
              { id: 'n1', type: 'sticky', x: 0, y: 0, width: 200, height: 140, text: 'Auth bug' },
              { id: 'n2', type: 'sticky', x: 50, y: 50, width: 200, height: 140, text: 'SSO login' },
            ],
          }),
        commitJobResult: async (_jobId, body) => {
          commits.push(body);
          return { ok: true, committedMode: 'direct', status: 'completed' };
        },
        reportJobFailure: async () => ({ ok: true, refunded: false, status: 'failed' }),
      },
      callAiGatewayChat: async () => ({
        content: JSON.stringify({
          clusters: [{ title: 'Identity', color: '#bfdbfe', itemIds: ['n1', 'n2'] }],
          summary: 'Grouped identity items.',
          actionItems: ['Prioritize SSO fix'],
        }),
        model: 'google/gemini-2.5-flash',
      }),
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_cluster_1',
      taskType: 'board-ai-cluster',
      idempotencyKey: 'idem-cluster-1',
      ownerId: 'org_test',
      isPremium: true,
      payload: {
        jobId: 'job_cluster_1',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        items: [
          { id: 'n1', type: 'sticky', text: 'Auth bug' },
          { id: 'n2', type: 'sticky', text: 'SSO login' },
        ],
      },
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(commits).toHaveLength(1);
    const shapes = commits[0].payload.shapes as Array<Record<string, unknown>>;
    expect(shapes.some((s) => s.type === 'frame' && s.title === 'Identity')).toBe(true);
    expect(commits[0].layoutReport?.issueCount).toBe(0);
  });

  test('board-ai-synthesize-article converts Markdown to TipTap + HTML, streams preview, and preserves articleId across revisions', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    const commits: InternalJobCommitRequest[] = [];
    const previewChunks: string[] = [];

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 1,
      onPreviewText: (_jobId, chunk) => {
        previewChunks.push(chunk);
      },
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'board-ai-synthesize-article',
            preferDraft: true,
          }),
        commitJobResult: async (_jobId, body) => {
          commits.push(body);
          return {
            ok: true,
            committedMode: 'draft',
            status: 'waiting_review',
            draftId: body.draftId || 'draft_synth_1',
          };
        },
        reportJobFailure: async () => ({ ok: true, refunded: false, status: 'failed' }),
      },
      callAiGatewayChat: async (req) => ({
        content: JSON.stringify({
          title: commits.length === 0 ? 'Architecture PRD v1' : 'Architecture PRD v2',
          excerpt: 'Structured synthesis from board.',
          markdown: '## Overview\n\n- Node A connects to Node B',
        }),
        model: req.model || 'google/gemini-2.5-flash',
      }),
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_synth_1',
      taskType: 'board-ai-synthesize-article',
      idempotencyKey: 'idem-synth-1',
      ownerId: 'org_test',
      isPremium: true,
      payload: {
        jobId: 'job_synth_1',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        boardName: 'Core Platform',
        nodes: [{ id: 'a', type: 'rectangle', title: 'Node A' }],
        edges: [{ from: 'a', to: 'b', label: 'calls' }],
      },
    });

    await waitForCondition(() => commits.length === 1);
    expect(commits[0].payload.html).toContain('<h2>Overview</h2>');
    expect((commits[0].payload.content as { type: string }).type).toBe('doc');
    const firstArticleId = commits[0].payload.articleId;
    expect(typeof firstArticleId).toBe('string');
    expect(previewChunks.join('')).toContain('Architecture PRD v1');

    // Revise once and ensure same articleId is preserved in-place
    await dispatcher.resumeWaitpoint(commits[0].waitpointTokenId!, {
      action: 'revise',
      reviewNote: 'Add SLO section',
      actorUserId: 'reviewer_1',
    });

    await waitForCondition(() => commits.length === 2);
    expect(commits[1].payload.articleId).toBe(firstArticleId);
    expect(commits[1].draftId).toBe('draft_synth_1');

    await dispatcher.resumeWaitpoint(commits[1].waitpointTokenId!, {
      action: 'discarded',
      actorUserId: 'reviewer_1',
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
  });

  test('article-selection-to-diagram generates sequence diagram and commits cleanly', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    const commits: InternalJobCommitRequest[] = [];

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 1,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'article-selection-to-diagram',
            preferDraft: false,
          }),
        commitJobResult: async (_jobId, body) => {
          commits.push(body);
          return { ok: true, committedMode: 'direct', status: 'completed' };
        },
        reportJobFailure: async () => ({ ok: true, refunded: false, status: 'failed' }),
      },
      callAiGatewayChat: async () => ({
        content: JSON.stringify({
          name: 'OAuth Login Sequence',
          type: 'sequence',
          participants: [
            { id: 'browser', name: 'Browser', kind: 'client' },
            { id: 'auth', name: 'Auth Server', kind: 'service' },
          ],
          messages: [
            { from: 'browser', to: 'auth', label: 'Authorize', type: 'request' },
            { from: 'auth', to: 'browser', label: 'ID Token', type: 'response' },
          ],
        }),
        model: 'google/gemini-2.5-flash',
      }),
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_sel_1',
      taskType: 'article-selection-to-diagram',
      idempotencyKey: 'idem-sel-1',
      ownerId: 'org_test',
      isPremium: true,
      payload: {
        jobId: 'job_sel_1',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        diagramType: 'sequence',
        text: 'Browser sends authorization request to Auth Server and receives an ID Token.',
      },
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(commits).toHaveLength(1);
    const board = commits[0].payload.board as { diagram: { type: string } };
    expect(board.diagram.type).toBe('sequence');
  });

  test('asset-generate-image uploads via presigned S3 URL without sending base64 in commit payload', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    const commits: InternalJobCommitRequest[] = [];
    const uploaded: Array<{ uploadUrl: string; contentType: string; byteLength: number }> = [];
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 1,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'asset-generate-image',
            boardId: null,
            boardOwnerId: null,
            presignedAssetUpload: {
              uploadUrl: 'https://s3.example.test/presigned-put',
              publicUrl: 'https://cdn.example.test/assets/u1/img1.png',
              key: 'assets/u1/img1.png',
              contentType: 'image/png',
              expiresAt: new Date(Date.now() + 300_000).toISOString(),
            },
          }),
        commitJobResult: async (_jobId, body) => {
          commits.push(body);
          return { ok: true, committedMode: 'asset', status: 'completed' };
        },
        reportJobFailure: async () => ({ ok: true, refunded: false, status: 'failed' }),
      },
      callAiGatewayImage: async (req) =>
        runLlmGenerateImageSubtask(
          { jobId: 'job_img_1', prompt: req.prompt, size: req.size },
          {
            callImage: (imgReq) =>
              callAiGatewayImage({
                ...imgReq,
                baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
                token: 'nt_test_key',
                fetchImpl: (async () =>
                  new Response(
                    JSON.stringify({
                      modelVersion: 'gemini-3-1-flash-image',
                      candidates: [
                        {
                          content: {
                            parts: [
                              {
                                inlineData: {
                                  mimeType: 'image/png',
                                  data: tinyPngDataUrl.replace(/^data:image\/png;base64,/, ''),
                                },
                              },
                            ],
                          },
                        },
                      ],
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                  )) as typeof fetch,
              }),
          },
        ),
      uploadPresignedAsset: async ({ uploadUrl, contentType, body }) => {
        uploaded.push({ uploadUrl, contentType, byteLength: body.byteLength });
      },
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_img_1',
      taskType: 'asset-generate-image',
      idempotencyKey: 'idem-img-1',
      ownerId: 'org_test',
      isPremium: true,
      payload: {
        jobId: 'job_img_1',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'Minimalist architectural blueprint isometric icon',
        size: '1024x1024',
      },
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(uploaded).toHaveLength(1);
    expect(uploaded[0].uploadUrl).toBe('https://s3.example.test/presigned-put');
    expect(uploaded[0].contentType).toBe('image/png');
    expect(uploaded[0].byteLength).toBeGreaterThan(0);

    expect(commits).toHaveLength(1);
    const asset = commits[0].payload.asset as Record<string, unknown>;
    expect(asset.storageKey).toBe('assets/u1/img1.png');
    expect(asset.url).toBe('https://cdn.example.test/assets/u1/img1.png');
    expect(asset.dataUrl).toBe('');
  });
});

describe('AC-DW-10: Static guardrails audit across all exported Trigger tasks, config, and queues', () => {
  test('all 8 exported tasks enforce maxDuration <= 300, retry.maxAttempts <= 3, machine = small-1x, and queue concurrency <= 20', () => {
    const expectedIds: readonly (AiJobTaskType | 'llm-complete' | 'llm-generate-image')[] = [
      'llm-complete',
      'llm-generate-image',
      'board-ai-generate',
      'board-ai-cluster',
      'board-ai-synthesize-article',
      'article-selection-to-diagram',
      'article-generate-document',
      'asset-generate-image',
    ];

    expect(ALL_TRIGGER_TASKS).toHaveLength(8);
    expect(ALL_TRIGGER_TASKS.map((t) => t.id).sort()).toEqual([...expectedIds].sort());

    expect(TRIGGER_TASK_GUARDRAILS).toHaveLength(8);
    expect(TRIGGER_TASK_GUARDRAILS.map((c) => c.id).sort()).toEqual([...expectedIds].sort());

    for (const config of TRIGGER_TASK_GUARDRAILS) {
      expect(config.machine).toBe('small-1x');
      expect(config.maxDuration).toBeGreaterThan(0);
      expect(config.maxDuration).toBeLessThanOrEqual(300);
      if (config.id !== 'llm-complete') {
        expect(config.maxDuration).toBeLessThanOrEqual(240);
      } else {
        expect(config.maxDuration).toBe(90);
      }
      expect(config.retry.maxAttempts).toBeLessThanOrEqual(3);
      expect(config.retry.maxAttempts).toBe(3);

      if (config.id === 'llm-generate-image' || config.id === 'asset-generate-image') {
        expect('queue' in config && config.queue).toBe(aiImageQueue);
      }
    }

    // Global trigger.config.ts guardrails
    expect(triggerConfig.project).toBe('proj_soxkusdbwzervhwmumtb');
    expect(triggerConfig.maxDuration).toBeLessThanOrEqual(300);
    expect(triggerConfig.retries?.default?.maxAttempts).toBeLessThanOrEqual(3);

    // Queue concurrency total cap: 10 + 4 + 4 === 18 <= 20
    expect(AI_QUEUE_CONCURRENCY_LIMITS['ai-premium']).toBe(10);
    expect(AI_QUEUE_CONCURRENCY_LIMITS['ai-free']).toBe(4);
    expect(AI_QUEUE_CONCURRENCY_LIMITS['ai-image']).toBe(4);
    expect(
      AI_QUEUE_CONCURRENCY_LIMITS['ai-premium'] +
        AI_QUEUE_CONCURRENCY_LIMITS['ai-free'] +
        AI_QUEUE_CONCURRENCY_LIMITS['ai-image'],
    ).toBe(18);
    expect(TOTAL_AI_QUEUE_CONCURRENCY).toBe(18);
    expect(TOTAL_AI_QUEUE_CONCURRENCY).toBeLessThanOrEqual(20);

    // Subtask global OpenRouter concurrency queues & default llm-complete queue
    expect(LLM_QUEUE_CONCURRENCY_LIMITS['llm-premium']).toBe(10);
    expect(LLM_QUEUE_CONCURRENCY_LIMITS['llm-free']).toBe(4);
    expect(llmPremiumQueue.name).toBe('llm-premium');
    expect(llmFreeQueue.name).toBe('llm-free');
    expect(LLM_COMPLETE_TASK_CONFIG.queue).toBe(llmFreeQueue);

    // Deploy workflow pins Trigger CLI version and watches server/assetTypes.ts
    const deployWorkflow = readFileSync(
      resolve(process.cwd(), '.github/workflows/deploy-trigger.yml'),
      'utf8',
    );
    expect(deployWorkflow).toContain('trigger.dev@4.9.3');
    expect(deployWorkflow).not.toContain('trigger.dev@latest');
    expect(deployWorkflow).toContain('server/assetTypes.ts');
  });
});

describe('PR #74 Wave A2 Remediation Regressions', () => {
  test('1. llm-complete & llm-generate-image route to global llm-premium (priority 300) vs llm-free (priority 0) without per-user concurrencyKey', async () => {
    const llmCalls: Array<{ payload: Record<string, unknown>; options?: Record<string, unknown> }> =
      [];
    const imgCalls: Array<{ payload: Record<string, unknown>; options?: Record<string, unknown> }> =
      [];

    const mockLlmSubtask = {
      triggerAndWait: (async (payload: unknown, options?: unknown) => {
        llmCalls.push({
          payload: payload as Record<string, unknown>,
          options: options as Record<string, unknown>,
        });
        return {
          ok: true as const,
          output: { content: VALID_FLOWCHART_JSON, model: 'google/gemini-2.5-flash' },
        };
      }) as unknown as Parameters<typeof createTriggerWorkflowRuntime>[0] extends {
        llmComplete?: infer T;
      }
        ? NonNullable<T>
        : never,
    };

    const mockImgSubtask = {
      triggerAndWait: (async (payload: unknown, options?: unknown) => {
        imgCalls.push({
          payload: payload as Record<string, unknown>,
          options: options as Record<string, unknown>,
        });
        return {
          ok: true as const,
          output: {
            imageUrl:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            model: 'google/gemini-2.5-flash-image',
          },
        };
      }) as unknown as Parameters<typeof createTriggerWorkflowRuntime>[0] extends {
        llmGenerateImage?: infer T;
      }
        ? NonNullable<T>
        : never,
    };

    const premiumRuntime = createTriggerWorkflowRuntime({
      isPremium: true,
      llmComplete: mockLlmSubtask,
      llmGenerateImage: mockImgSubtask,
    });
    const freeRuntime = createTriggerWorkflowRuntime({
      isPremium: false,
      llmComplete: mockLlmSubtask,
      llmGenerateImage: mockImgSubtask,
    });

    await premiumRuntime.callLlmComplete({
      jobId: 'job_q_prem',
      round: 0,
      idempotencyKey: 'llm:job_q_prem:r0',
      messages: [{ role: 'user', content: 'hi' }],
      isPremium: true,
      responseValidation: 'diagram_json',
    });

    await freeRuntime.callLlmComplete({
      jobId: 'job_q_free',
      round: 0,
      idempotencyKey: 'llm:job_q_free:r0',
      messages: [{ role: 'user', content: 'hi' }],
      isPremium: false,
      responseValidation: 'diagram_json',
    });

    await premiumRuntime.callLlmGenerateImage({
      jobId: 'job_img_prem',
      idempotencyKey: 'img:job_img_prem',
      prompt: 'isometric diagram',
      isPremium: true,
    });

    await freeRuntime.callLlmGenerateImage({
      jobId: 'job_img_free',
      idempotencyKey: 'img:job_img_free',
      prompt: 'isometric diagram',
      isPremium: false,
    });

    expect(llmCalls).toHaveLength(2);
    expect(llmCalls[0].options?.queue).toBe('llm-premium');
    expect(llmCalls[0].options?.priority).toBe(300);
    expect(llmCalls[0].options?.concurrencyKey).toBeUndefined();
    expect(llmCalls[0].payload.isPremium).toBe(true);
    expect(llmCalls[0].payload.responseValidation).toBe('diagram_json');

    expect(llmCalls[1].options?.queue).toBe('llm-free');
    expect(llmCalls[1].options?.priority).toBe(0);
    expect(llmCalls[1].options?.concurrencyKey).toBeUndefined();
    expect(llmCalls[1].payload.isPremium).toBe(false);

    expect(imgCalls).toHaveLength(2);
    expect(imgCalls[0].options?.queue).toBe('ai-image');
    expect(imgCalls[0].options?.priority).toBe(300);
    expect(imgCalls[1].options?.queue).toBe('ai-image');
    expect(imgCalls[1].options?.priority).toBe(0);
  });

  test('2. internalApi retry matrix: 402/409/413/422 abort on attempt 1 with 1 fetch, 500 fails fast without 3x retries, 503 retries and recovers, secret.trim() is consistent', async () => {
    for (const status of [400, 401, 402, 403, 404, 409, 413, 422]) {
      let fetchCalls = 0;
      const client = createInternalApiClient({
        baseUrl: 'https://api.example.test',
        secret: '  test-secret-with-spaces  ',
        retryBaseDelayMs: 0,
        maxAttempts: 3,
        fetchImpl: (async () => {
          fetchCalls += 1;
          return new Response(JSON.stringify({ error: `err_${status}` }), { status });
        }) as typeof fetch,
      });

      await expect(
        client.commitJobResult('job_matrix', {
          commitKey: 'commit:job_matrix:r0',
          round: 0,
          kind: 'board-ai-generate',
          payload: {},
        }),
      ).rejects.toBeInstanceOf(AbortTaskRunError);
      expect(fetchCalls).toBe(1);
    }

    // HTTP 500 fails fast on attempt 1 without looping inside internalApi (avoids 3x3=9 amplification)
    let calls500 = 0;
    const client500 = createInternalApiClient({
      baseUrl: 'https://api.example.test',
      secret: 'test-secret',
      retryBaseDelayMs: 0,
      maxAttempts: 3,
      fetchImpl: (async () => {
        calls500 += 1;
        return new Response(JSON.stringify({ error: 'internal server error' }), { status: 500 });
      }) as typeof fetch,
    });
    await expect(client500.fetchJobContext('job_500')).rejects.toThrow('failed (500)');
    expect(calls500).toBe(1);

    // HTTP 503 retries and recovers cleanly
    let calls503 = 0;
    const client503 = createInternalApiClient({
      baseUrl: 'https://api.example.test',
      secret: 'test-secret',
      retryBaseDelayMs: 0,
      maxAttempts: 3,
      fetchImpl: (async () => {
        calls503 += 1;
        if (calls503 < 3) {
          return new Response(JSON.stringify({ error: 'service unavailable' }), { status: 503 });
        }
        return new Response(JSON.stringify(createBaseContext({ jobId: 'job_503' })), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });
    const ctx = await client503.fetchJobContext('job_503');
    expect(ctx.jobId).toBe('job_503');
    expect(calls503).toBe(3);

    // signInternalRequest consistently trims secret
    const sigTrimmed = signInternalRequest({
      secret: 'my-secret',
      timestamp: '1764900000000',
      method: 'POST',
      pathWithQuery: '/api/internal/ai-jobs/j1/commit',
      rawBody: '{"ok":true}',
    });
    const sigPadded = signInternalRequest({
      secret: '  my-secret \n',
      timestamp: '1764900000000',
      method: 'POST',
      pathWithQuery: '/api/internal/ai-jobs/j1/commit',
      rawBody: '{"ok":true}',
    });
    expect(sigPadded).toBe(sigTrimmed);
  });

  test('3A. aiGatewayClient throws on mid-stream SSE error frames instead of returning truncated text', async () => {
    const makeSseStream = (chunks: string[]) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          for (const chunk of chunks) {
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        },
      });

    // Mid-stream 502 error frame after partial JSON delta -> AiGatewayRetryableError
    await expect(
      callAiGatewayChat({
        baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
        token: 'nt_test_key',
        messages: [{ role: 'user', content: 'Generate article' }],
        onChunk: () => {},
        fetchImpl: (async () =>
          new Response(
            makeSseStream([
              'data: {"choices":[{"delta":{"content":"{\\"title\\":\\"Partial"}}]}\n\n',
              'data: {"error":{"message":"Upstream provider disconnected","code":502}}\n\n',
            ]),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          )) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(AiGatewayRetryableError);

    // Mid-stream 401 error frame -> AbortTaskRunError
    await expect(
      callAiGatewayChat({
        baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
        token: 'nt_test_key',
        messages: [{ role: 'user', content: 'Generate article' }],
        onChunk: () => {},
        fetchImpl: (async () =>
          new Response(
            makeSseStream([
              'data: {"error":{"message":"Invalid API key","code":401}}\n\n',
            ]),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          )) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(AbortTaskRunError);

    // Mid-stream finish_reason="error" -> AiGatewayRetryableError
    await expect(
      callAiGatewayChat({
        baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
        token: 'nt_test_key',
        messages: [{ role: 'user', content: 'Generate article' }],
        onChunk: () => {},
        fetchImpl: (async () =>
          new Response(
            makeSseStream([
              'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"error"}]}\n\n',
            ]),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          )) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(AiGatewayRetryableError);
  });

  test('3B. llm-complete validates structured output before returning and article-generate-document retries {} and never saves raw prompt', async () => {
    // Subtask rejects `{}` before returning so Trigger.dev never caches corrupt output under idempotencyKey
    await expect(
      runLlmCompleteSubtask(
        {
          jobId: 'job_empty_obj',
          round: 0,
          messages: [{ role: 'user', content: 'Write a design doc' }],
          responseValidation: 'article_json',
        },
        {
          callChat: async () => ({ content: '{}', model: 'google/gemini-2.5-flash' }),
        },
      ),
    ).rejects.toThrow('incomplete or invalid structured output');

    // End-to-end recovery: model returns `{}` on attempts 1 & 2, valid article on attempt 3
    const dispatcherRecover = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    let recoverCalls = 0;
    const recoverCommits: InternalJobCommitRequest[] = [];
    const recoverArtifacts: Array<Record<string, unknown>> = [];

    registerAllLocalJobRunners({
      dispatcher: dispatcherRecover,
      retryBaseDelayMs: 0,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'article-generate-document',
            boardId: null,
            boardOwnerId: null,
          }),
        commitJobResult: async (_jobId, body) => {
          recoverCommits.push(body);
          return { ok: true, committedMode: 'article', status: 'completed' };
        },
        reportJobFailure: async () => ({ ok: true, refunded: true, status: 'refunded' }),
        updateJobProgress: async (_jobId, _progress, patch) => {
          if (patch) recoverArtifacts.push(patch);
        },
      },
      callAiGatewayChat: async () => {
        recoverCalls += 1;
        if (recoverCalls < 3) {
          return { content: '{}', model: 'google/gemini-2.5-flash' };
        }
        return {
          content: JSON.stringify({
            title: 'Real Generated Doc',
            excerpt: 'Actual generated summary.',
            content: '## Introduction\n\nReal generated article body.',
          }),
          model: 'google/gemini-2.5-flash',
        };
      },
    });

    const runRecover = await dispatcherRecover.enqueueJob({
      jobId: 'job_art_recover',
      taskType: 'article-generate-document',
      idempotencyKey: 'idem-art-recover',
      ownerId: 'org_test',
      isPremium: false,
      payload: {
        jobId: 'job_art_recover',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'RAW_PROMPT_MUST_NEVER_BE_SAVED_AS_BODY',
      },
    });

    const recoverStatus = await dispatcherRecover.waitForRun(runRecover.runId!);
    expect(recoverStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(recoverCalls).toBe(3);
    expect(recoverCommits).toHaveLength(1);
    const committedArticle = recoverCommits[0].payload.article as { markdown: string };
    expect(committedArticle.markdown).toContain('Real generated article body.');
    expect(committedArticle.markdown).not.toContain('RAW_PROMPT_MUST_NEVER_BE_SAVED_AS_BODY');
    // Corrupt `{}` was never persisted into step_artifacts
    expect(JSON.stringify(recoverArtifacts)).not.toContain('"{}"');

    // End-to-end persistent `{}` fails & refunds instead of writing raw prompt
    const dispatcherFail = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    const failCommits: InternalJobCommitRequest[] = [];
    const failReports: InternalJobFailRequest[] = [];
    let failCalls = 0;

    registerAllLocalJobRunners({
      dispatcher: dispatcherFail,
      retryBaseDelayMs: 0,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'article-generate-document',
            boardId: null,
            boardOwnerId: null,
          }),
        commitJobResult: async (_jobId, body) => {
          failCommits.push(body);
          return { ok: true, committedMode: 'article', status: 'completed' };
        },
        reportJobFailure: async (_jobId, body) => {
          failReports.push(body);
          return { ok: true, refunded: true, status: 'refunded' };
        },
      },
      callAiGatewayChat: async () => {
        failCalls += 1;
        return { content: '{}', model: 'google/gemini-2.5-flash' };
      },
    });

    const runFail = await dispatcherFail.enqueueJob({
      jobId: 'job_art_empty_fail',
      taskType: 'article-generate-document',
      idempotencyKey: 'idem-art-empty-fail',
      ownerId: 'org_test',
      isPremium: false,
      payload: {
        jobId: 'job_art_empty_fail',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'RAW_PROMPT_MUST_NEVER_BE_SAVED_AS_BODY',
      },
    });

    const failStatus = await dispatcherFail.waitForRun(runFail.runId!);
    expect(failStatus?.status).toBe('FAILED');
    expect(failCalls).toBe(3);
    expect(failCommits).toHaveLength(0);
    expect(failReports).toHaveLength(1);
    expect(failReports[0].targetStatus).toBe('refunded');
  });

  test('4A. parent retry with context.job.revisionCount === 1 & draftId resumes at Round 1 without replaying Round 0, and board-ai-synthesize-article uses deterministic stableArticleId', async () => {
    const llmRounds: number[] = [];
    const commitCalls: InternalJobCommitRequest[] = [];

    const runtime: WorkflowRuntime = {
      fetchJobContext: async (jobId) =>
        ({
          ...createBaseContext({
            jobId,
            revisionCount: 1,
            draftId: 'draft_existing_r1',
            maxRevisions: 2,
          }),
          job: {
            revisionCount: 1,
            draftId: 'draft_existing_r1',
            stepArtifacts: {
              reviewNote_r1: 'Add read replica',
            },
          },
        }) as InternalJobContextResponse,
      commitJobResult: async (_jobId, body) => {
        commitCalls.push(body);
        return {
          ok: true,
          committedMode: 'draft',
          status: 'waiting_review',
          draftId: 'draft_existing_r1',
        };
      },
      callLlmComplete: async (params) => {
        llmRounds.push(params.round);
        return { content: REVISED_FLOWCHART_JSON, model: 'google/gemini-2.5-flash' };
      },
      callLlmGenerateImage: async () => {
        throw new Error('unused');
      },
      createWaitpointToken: async (options) => ({
        tokenId: `wp_${options.idempotencyKey}`,
        waitForDecision: async () => ({
          ok: true,
          output: { action: 'merged', actorUserId: 'reviewer_1' },
        }),
      }),
    };

    const result = await executeBoardAiGenerateWorkflow(
      {
        jobId: 'job_resume_r1',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        prompt: 'Orders architecture',
      },
      runtime,
    );

    expect(result.status).toBe('completed');
    expect(llmRounds).toEqual([1]);
    expect(commitCalls).toHaveLength(1);
    expect(commitCalls[0].round).toBe(1);
    expect(commitCalls[0].commitKey).toBe('commit:job_resume_r1:r1');
    expect(commitCalls[0].draftId).toBe('draft_existing_r1');

    // Deterministic stableArticleId across fresh retries of board-ai-synthesize-article
    const synthArticleIds: string[] = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const synthRuntime: WorkflowRuntime = {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'board-ai-synthesize-article',
            preferDraft: false,
          }),
        commitJobResult: async (_jobId, body) => {
          synthArticleIds.push(body.payload.articleId as string);
          return { ok: true, committedMode: 'direct', status: 'completed' };
        },
        callLlmComplete: async () => ({
          content: JSON.stringify({
            title: 'System Design',
            excerpt: 'Summary',
            markdown: '## Architecture\n\nDetails here.',
          }),
          model: 'google/gemini-2.5-flash',
        }),
        callLlmGenerateImage: async () => {
          throw new Error('unused');
        },
        createWaitpointToken: async (options) => ({
          tokenId: `wp_${options.idempotencyKey}`,
          waitForDecision: async () => ({
            ok: true,
            output: { action: 'merged', actorUserId: 'user_test' },
          }),
        }),
      };

      await executeBoardAiSynthesizeArticleWorkflow(
        {
          jobId: 'job_synth_det_42',
          ownerId: 'org_test',
          userId: 'user_test',
          workspaceId: 'default',
          projectId: 'default',
          boardId: 'board_1',
          boardOwnerId: 'org_test',
          nodes: [{ id: 'n1', type: 'rectangle', title: 'Gateway' }],
          edges: [],
        },
        synthRuntime,
      );
    }

    expect(synthArticleIds).toHaveLength(2);
    expect(synthArticleIds[0]).toBe('ai-synth-job_synth_det_42');
    expect(synthArticleIds[1]).toBe(synthArticleIds[0]);
  });

  test('4B. canvas commits include directDelta (addedShapes & updatedShapePatches) alongside draftSnapshot', async () => {
    const existingShapes: Record<string, unknown>[] = [
      { id: 'human-1', type: 'sticky', x: 0, y: 0, width: 200, height: 140, text: 'Auth bug' },
      { id: 'human-2', type: 'sticky', x: 260, y: 0, width: 200, height: 140, text: 'SSO login' },
      { id: 'unrelated-1', type: 'rectangle', x: 600, y: 0, width: 180, height: 90, text: 'Keep untouched' },
    ];

    // 1) board-ai-generate directDelta
    const genCommits: InternalJobCommitRequest[] = [];
    await executeBoardAiGenerateWorkflow(
      {
        jobId: 'job_delta_gen',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        prompt: 'Orders diagram',
      },
      {
        fetchJobContext: async (jobId) =>
          createBaseContext({ jobId, baseShapes: existingShapes, preferDraft: false }),
        commitJobResult: async (_jobId, body) => {
          genCommits.push(body);
          return { ok: true, committedMode: 'direct', status: 'completed' };
        },
        callLlmComplete: async () => ({
          content: VALID_FLOWCHART_JSON,
          model: 'google/gemini-2.5-flash',
        }),
        callLlmGenerateImage: async () => {
          throw new Error('unused');
        },
        createWaitpointToken: async () => ({
          tokenId: 'wp_gen',
          waitForDecision: async () => ({ ok: true, output: { action: 'merged', actorUserId: 'u' } }),
        }),
      },
    );

    const genDelta = genCommits[0].payload.directDelta as {
      addedShapes: Array<Record<string, unknown>>;
      updatedShapePatches: unknown[];
    };
    expect(genCommits[0].payload.draftSnapshot).toBeDefined();
    expect(genDelta.addedShapes.length).toBeGreaterThan(0);
    expect(genDelta.addedShapes.some((s) => s.id === 'human-1' || s.id === 'unrelated-1')).toBe(
      false,
    );
    expect(genDelta.updatedShapePatches).toEqual([]);

    // 2) article-selection-to-diagram directDelta
    const selCommits: InternalJobCommitRequest[] = [];
    await executeArticleSelectionToDiagramWorkflow(
      {
        jobId: 'job_delta_sel',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        text: 'Client calls API Gateway which talks to Orders Service.',
      },
      {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'article-selection-to-diagram',
            baseShapes: existingShapes,
            preferDraft: false,
          }),
        commitJobResult: async (_jobId, body) => {
          selCommits.push(body);
          return { ok: true, committedMode: 'direct', status: 'completed' };
        },
        callLlmComplete: async () => ({
          content: VALID_FLOWCHART_JSON,
          model: 'google/gemini-2.5-flash',
        }),
        callLlmGenerateImage: async () => {
          throw new Error('unused');
        },
        createWaitpointToken: async () => ({
          tokenId: 'wp_sel',
          waitForDecision: async () => ({ ok: true, output: { action: 'merged', actorUserId: 'u' } }),
        }),
      },
    );

    const selDelta = selCommits[0].payload.directDelta as {
      addedShapes: Array<Record<string, unknown>>;
      updatedShapePatches: unknown[];
    };
    expect(selDelta.addedShapes.length).toBeGreaterThan(0);
    expect(selDelta.addedShapes.some((s) => s.id === 'human-1')).toBe(false);
    expect(selDelta.updatedShapePatches).toEqual([]);

    // 3) board-ai-cluster directDelta: addedShapes = new frames only; updatedShapePatches = clustered items only
    const clusterCommits: InternalJobCommitRequest[] = [];
    await executeBoardAiClusterWorkflow(
      {
        jobId: 'job_delta_cluster',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'board_1',
        boardOwnerId: 'org_test',
        items: [
          { id: 'human-1', type: 'sticky', text: 'Auth bug' },
          { id: 'human-2', type: 'sticky', text: 'SSO login' },
        ],
      },
      {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'board-ai-cluster',
            baseShapes: existingShapes,
            preferDraft: false,
          }),
        commitJobResult: async (_jobId, body) => {
          clusterCommits.push(body);
          return { ok: true, committedMode: 'direct', status: 'completed' };
        },
        callLlmComplete: async () => ({
          content: JSON.stringify({
            clusters: [{ title: 'Identity', color: '#bfdbfe', itemIds: ['human-1', 'human-2'] }],
            summary: 'Identity cluster',
            actionItems: [],
          }),
          model: 'google/gemini-2.5-flash',
        }),
        callLlmGenerateImage: async () => {
          throw new Error('unused');
        },
        createWaitpointToken: async () => ({
          tokenId: 'wp_cluster',
          waitForDecision: async () => ({ ok: true, output: { action: 'merged', actorUserId: 'u' } }),
        }),
      },
    );

    const clusterDelta = clusterCommits[0].payload.directDelta as {
      addedShapes: Array<Record<string, unknown>>;
      updatedShapePatches: Array<{ id: string; x: number; y: number; frameId: string | null }>;
    };
    expect(clusterDelta.addedShapes).toHaveLength(1);
    expect(clusterDelta.addedShapes[0].type).toBe('frame');
    expect(clusterDelta.updatedShapePatches.map((p) => p.id).sort()).toEqual([
      'human-1',
      'human-2',
    ]);
    for (const patch of clusterDelta.updatedShapePatches) {
      expect(patch.frameId).toBe(clusterDelta.addedShapes[0].id as string);
      expect(typeof patch.x).toBe('number');
      expect(typeof patch.y).toBe('number');
    }
  });

  test('5. asset-generate-image converts https:// image to data URL, blocks SSRF targets, and localRunners avoids base64 bloat in step_artifacts', async () => {
    // SSRF target validation blocks link-local metadata, loopback, RFC1918, and non-HTTPS
    for (const blockedUrl of [
      'http://169.254.169.254/latest/meta-data/iam/security-credentials',
      'https://169.254.169.254/latest/meta-data',
      'https://127.0.0.1/secret.png',
      'https://localhost/secret.png',
      'https://10.0.0.5/internal.png',
      'https://172.16.0.1/internal.png',
      'https://192.168.1.10/internal.png',
      'https://[::ffff:169.254.169.254]/meta.png',
      'http://cdn.example.com/non-https.png',
    ]) {
      expect(() => validatePublicHttpsImageUrl(blockedUrl)).toThrow(AbortTaskRunError);
    }

    // Rejects non-image Content-Type (e.g., text/html)
    await expect(
      normalizeImageUrlToDataUrl('https://cdn.example.test/evil.html', {
        fetchImpl: (async () =>
          new Response('<html><body>not an image</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          })) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(AbortTaskRunError);

    // End-to-end: OpenRouter returns https:// PNG URL -> converted to data:image/png;base64,...
    // AND Step 3 commit retries without re-calling OpenRouter AND step_artifacts stores only lightweight metadata!
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    let imageGenCalls = 0;
    let remoteFetchCalls = 0;
    const commits: InternalJobCommitRequest[] = [];
    const artifactPatches: Array<Record<string, unknown>> = [];

    registerAllLocalJobRunners({
      dispatcher,
      retryBaseDelayMs: 0,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'asset-generate-image',
            boardId: null,
            boardOwnerId: null,
            presignedAssetUpload: null,
          }),
        commitJobResult: async (_jobId, body) => {
          commits.push(body);
          if (commits.length === 1) {
            throw new Error('Transient 503 during image commit');
          }
          return { ok: true, committedMode: 'asset', status: 'completed' };
        },
        reportJobFailure: async () => ({ ok: true, refunded: true, status: 'refunded' }),
        updateJobProgress: async (_jobId, _progress, patch) => {
          if (patch) artifactPatches.push(patch);
        },
      },
      callAiGatewayImage: async () => {
        imageGenCalls += 1;
        return {
          imageUrl: 'https://images.example.test/generated/blueprint.png',
          model: 'google/gemini-2.5-flash-image',
        };
      },
      fetchRemoteImage: (async (url) => {
        remoteFetchCalls += 1;
        expect(String(url)).toBe('https://images.example.test/generated/blueprint.png');
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }) as typeof fetch,
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_img_https_1',
      taskType: 'asset-generate-image',
      idempotencyKey: 'idem-img-https-1',
      ownerId: 'org_test',
      isPremium: true,
      payload: {
        jobId: 'job_img_https_1',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'Blueprint icon from https url',
        size: '1024x1024',
      },
    });

    const status = await dispatcher.waitForRun(enqueued.runId!);
    expect(status).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(imageGenCalls).toBe(1);
    expect(remoteFetchCalls).toBe(1);
    expect(commits).toHaveLength(2);
    const committedAsset = commits[1].payload.asset as { dataUrl: string; mimeType: string };
    expect(committedAsset.mimeType).toBe('image/png');
    expect(committedAsset.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    // step_artifacts MUST contain lightweight metadata only — NEVER base64 data:image/... strings
    expect(artifactPatches.length).toBeGreaterThan(0);
    const serializedPatches = JSON.stringify(artifactPatches);
    expect(serializedPatches).not.toContain('data:image/');
    const checkpointMeta = artifactPatches[0]['checkpoint:img:job_img_https_1'] as {
      cachedInMemory: boolean;
      mimeType: string;
      sizeBytes: number;
    };
    expect(checkpointMeta.cachedInMemory).toBe(true);
    expect(checkpointMeta.mimeType).toBe('image/png');
    expect(checkpointMeta.sizeBytes).toBeGreaterThan(0);

    // End-to-end SSRF URL from OpenRouter aborts on attempt 1 with 0 retries & 1 refund
    const ssrfDispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    let ssrfImageCalls = 0;
    let ssrfRemoteFetchCalls = 0;
    const ssrfFailures: InternalJobFailRequest[] = [];

    registerAllLocalJobRunners({
      dispatcher: ssrfDispatcher,
      retryBaseDelayMs: 0,
      api: {
        fetchJobContext: async (jobId) =>
          createBaseContext({
            jobId,
            taskType: 'asset-generate-image',
            boardId: null,
            boardOwnerId: null,
          }),
        commitJobResult: async () => ({ ok: true, committedMode: 'asset', status: 'completed' }),
        reportJobFailure: async (_jobId, body) => {
          ssrfFailures.push(body);
          return { ok: true, refunded: true, status: 'refunded' };
        },
      },
      callAiGatewayImage: async () => {
        ssrfImageCalls += 1;
        return {
          imageUrl: 'http://169.254.169.254/latest/meta-data/',
          model: 'google/gemini-2.5-flash-image',
        };
      },
      fetchRemoteImage: (async () => {
        ssrfRemoteFetchCalls += 1;
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }) as typeof fetch,
    });

    const ssrfRun = await ssrfDispatcher.enqueueJob({
      jobId: 'job_img_ssrf',
      taskType: 'asset-generate-image',
      idempotencyKey: 'idem-img-ssrf',
      ownerId: 'org_test',
      isPremium: false,
      payload: {
        jobId: 'job_img_ssrf',
        ownerId: 'org_test',
        userId: 'user_test',
        workspaceId: 'default',
        projectId: 'default',
        prompt: 'SSRF attempt',
      },
    });

    const ssrfStatus = await ssrfDispatcher.waitForRun(ssrfRun.runId!);
    expect(ssrfStatus?.status).toBe('FAILED');
    expect(ssrfImageCalls).toBe(1);
    expect(ssrfRemoteFetchCalls).toBe(0);
    expect(ssrfFailures).toHaveLength(1);
    expect(ssrfFailures[0].errorCode).toBe('non_retryable_error');
  });
});
