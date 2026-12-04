import { describe, expect, test } from 'bun:test';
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
  TOTAL_AI_QUEUE_CONCURRENCY,
  TRIGGER_TASK_GUARDRAILS,
} from '../trigger/index';
import {
  callOpenRouterChat,
  callOpenRouterImage,
  OpenRouterRetryableError,
  type OpenRouterChatRequest,
  type OpenRouterChatResult,
} from '../trigger/lib/openRouterClient';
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
      callOpenRouterChat: async (_req: OpenRouterChatRequest): Promise<OpenRouterChatResult> => {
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
      callOpenRouterChat: async () => {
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
      callOpenRouterChat: (req) =>
        callOpenRouterChat({ ...req, apiKey: 'test-key', fetchImpl: mockFetch }),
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
              callOpenRouterChat({
                ...req,
                apiKey: 'test-key',
                fetchImpl: (async () =>
                  new Response(`client error ${statusCode}`, { status: statusCode })) as typeof fetch,
              }),
          },
        ),
      ).rejects.toBeInstanceOf(AbortTaskRunError);
    }

    // Also verify 429 throws OpenRouterRetryableError directly from subtask runner
    await expect(
      runLlmCompleteSubtask(
        {
          jobId: 'job_429_direct',
          round: 0,
          messages: [{ role: 'user', content: 'hello' }],
        },
        {
          callChat: (req) =>
            callOpenRouterChat({
              ...req,
              apiKey: 'test-key',
              fetchImpl: (async () =>
                new Response('too many requests', {
                  status: 429,
                  headers: { 'Retry-After': '2' },
                })) as typeof fetch,
            }),
        },
      ),
    ).rejects.toBeInstanceOf(OpenRouterRetryableError);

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
      callOpenRouterChat: (req) =>
        callOpenRouterChat({
          ...req,
          apiKey: 'bad-key',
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
      callOpenRouterChat: (req) =>
        callOpenRouterChat({
          ...req,
          apiKey: 'test-key',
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
    const llmRequests: OpenRouterChatRequest[] = [];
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
      callOpenRouterChat: async (req) => {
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
      callOpenRouterChat: async () => {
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
      callOpenRouterChat: async () => ({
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
      callOpenRouterChat: async (req) => ({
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
      callOpenRouterChat: async () => ({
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
      callOpenRouterImage: async (req) =>
        runLlmGenerateImageSubtask(
          { jobId: 'job_img_1', prompt: req.prompt, size: req.size },
          {
            callImage: (imgReq) =>
              callOpenRouterImage({
                ...imgReq,
                apiKey: 'test-key',
                fetchImpl: (async () =>
                  new Response(
                    JSON.stringify({
                      model: 'google/gemini-2.5-flash-image',
                      choices: [{ message: { images: [{ image_url: { url: tinyPngDataUrl } }] } }],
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
  });
});
