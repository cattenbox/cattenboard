import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { AbortTaskRunError } from '@trigger.dev/sdk';
import {
  createDefaultJobDispatcher,
  LocalAsyncJobDispatcher,
  resolveQueueName,
  TriggerJobDispatcher,
  type TriggerSdkClient,
} from '../server/jobs/dispatcher';
import {
  AI_JOB_TASK_TYPES,
  DEFAULT_MAX_DRAFT_REVISIONS,
  FREE_MAX_CONCURRENT_AI_JOBS,
  isAiJobStatus,
  isAiJobTaskType,
  type DraftWaitpointDecision,
} from '../shared/aiJobs';
import triggerConfig from '../trigger.config';
import {
  buildInternalAuthHeaders,
  buildInternalSignaturePayload,
  createInternalApiClient,
  INTERNAL_TRIGGER_SIGNATURE_HEADER,
  INTERNAL_TRIGGER_TIMESTAMP_HEADER,
  signInternalRequest,
} from '../trigger/lib/internalApi';
import {
  callAiGatewayChat,
  AiGatewayRetryableError,
} from '../trigger/lib/aiGatewayClient';
import {
  AI_QUEUE_CONCURRENCY_LIMITS,
  TOTAL_AI_QUEUE_CONCURRENCY,
} from '../trigger/queues';

describe('shared/aiJobs & queue routing (AC-DW-07, AC-DW-10)', () => {
  test('validates task types, statuses, and constants', () => {
    expect(AI_JOB_TASK_TYPES).toHaveLength(6);
    expect(isAiJobTaskType('board-ai-generate')).toBe(true);
    expect(isAiJobTaskType('unknown-task')).toBe(false);
    expect(isAiJobStatus('waiting_review')).toBe(true);
    expect(isAiJobStatus('bogus')).toBe(false);
    expect(DEFAULT_MAX_DRAFT_REVISIONS).toBe(2);
    expect(FREE_MAX_CONCURRENT_AI_JOBS).toBe(2);
  });

  test('resolveQueueName isolates Premium, Free, and Image queues', () => {
    for (const taskType of AI_JOB_TASK_TYPES) {
      if (taskType === 'asset-generate-image') {
        expect(resolveQueueName(taskType, true)).toBe('ai-image');
        expect(resolveQueueName(taskType, false)).toBe('ai-image');
      } else {
        expect(resolveQueueName(taskType, true)).toBe('ai-premium');
        expect(resolveQueueName(taskType, false)).toBe('ai-free');
      }
    }
  });

  test('queue concurrency limits and trigger.config guardrails stay within caps', () => {
    expect(AI_QUEUE_CONCURRENCY_LIMITS['ai-premium']).toBe(10);
    expect(AI_QUEUE_CONCURRENCY_LIMITS['ai-free']).toBe(4);
    expect(AI_QUEUE_CONCURRENCY_LIMITS['ai-image']).toBe(4);
    expect(TOTAL_AI_QUEUE_CONCURRENCY).toBe(18);
    expect(TOTAL_AI_QUEUE_CONCURRENCY).toBeLessThanOrEqual(20);

    expect(triggerConfig.maxDuration).toBe(300);
    expect(triggerConfig.retries?.default?.maxAttempts).toBe(3);
    expect(triggerConfig.project).toMatch(/^proj_/);
  });
});

describe('TriggerJobDispatcher (AC-DW-06, AC-DW-07)', () => {
  test('routes Premium and Free jobs with job-scoped idempotencyKey, no free concurrencyKey sub-queues, tags, and single-run public token', async () => {
    const triggerCalls: Array<{ taskId: string; payload: unknown; options: unknown }> = [];
    const tokenCalls: Array<{
      scopes: { read: { runs: string[] } };
      expirationTime: string;
    }> = [];
    const completedTokens: Array<{ tokenId: string; decision: DraftWaitpointDecision }> = [];
    const canceledRuns: string[] = [];

    let runSeq = 0;
    const mockSdk: TriggerSdkClient = {
      trigger: async (taskId, payload, options) => {
        runSeq += 1;
        triggerCalls.push({ taskId, payload, options });
        return { id: `run_test_${runSeq}` };
      },
      createPublicToken: async (options) => {
        tokenCalls.push(options);
        return `pub_token_for_${options.scopes.read.runs[0]}`;
      },
      completeToken: async (tokenId, decision) => {
        completedTokens.push({ tokenId, decision });
        return { success: true };
      },
      cancelRun: async (runId) => {
        canceledRuns.push(runId);
        return { id: runId };
      },
      retrieveRun: async (runId) => {
        if (runId === 'run_test_1') {
          return { status: 'EXECUTING' };
        }
        return { status: 'FAILED', error: { message: 'Upstream OpenRouter 503' } };
      },
    };

    const dispatcher = new TriggerJobDispatcher({ sdk: mockSdk });
    expect(dispatcher.mode).toBe('trigger');

    // Premium diagram task -> ai-premium, priority 300, no free concurrencyKey
    const premResult = await dispatcher.enqueueJob({
      jobId: 'job_prem_1',
      taskType: 'board-ai-generate',
      idempotencyKey: 'idem-prem-1',
      ownerId: 'org_pro_1',
      isPremium: true,
      payload: { prompt: 'System architecture' },
    });

    expect(premResult).toEqual({
      mode: 'trigger',
      runId: 'run_test_1',
      queueName: 'ai-premium',
      publicAccessToken: 'pub_token_for_run_test_1',
    });

    expect(triggerCalls[0]).toEqual({
      taskId: 'board-ai-generate',
      payload: { prompt: 'System architecture' },
      options: {
        idempotencyKey: 'job:job_prem_1',
        queue: 'ai-premium',
        priority: 300,
        tags: ['owner:org_pro_1', 'job:job_prem_1', 'task:board-ai-generate'],
      },
    });

    // Strict single-run token scope check (`AC-DW-06`)
    expect(tokenCalls[0]).toEqual({
      scopes: {
        read: {
          runs: ['run_test_1'],
        },
      },
      expirationTime: '15m',
    });
    expect(tokenCalls[0].scopes.read.runs).toHaveLength(1);

    // Free diagram task -> ai-free, priority 0, NO per-owner concurrencyKey (Postgres enforces <=2/owner; ai-free enforces global 4-slot cap)
    const freeResult = await dispatcher.enqueueJob({
      jobId: 'job_free_1',
      taskType: 'board-ai-cluster',
      idempotencyKey: 'idem-free-1',
      ownerId: 'user_free_42',
      isPremium: false,
      payload: { items: [] },
    });

    expect(freeResult.queueName).toBe('ai-free');
    expect(triggerCalls[1].options).toEqual({
      idempotencyKey: 'job:job_free_1',
      queue: 'ai-free',
      priority: 0,
      tags: ['owner:user_free_42', 'job:job_free_1', 'task:board-ai-cluster'],
    });
    expect((triggerCalls[1].options as Record<string, unknown>).concurrencyKey).toBeUndefined();
    expect(tokenCalls[1].scopes.read.runs).toEqual(['run_test_2']);

    // Image task -> ai-image with priority differentiating Premium vs Free
    const imgResult = await dispatcher.enqueueJob({
      jobId: 'job_img_1',
      taskType: 'asset-generate-image',
      idempotencyKey: 'idem-img-1',
      ownerId: 'org_pro_1',
      isPremium: true,
      payload: { prompt: 'Minimalist studio desk' },
    });
    expect(imgResult.queueName).toBe('ai-image');
    expect((triggerCalls[2].options as { priority?: number }).priority).toBe(300);

    // Waitpoint resume, cancel, and run status mapping
    const decision: DraftWaitpointDecision = {
      action: 'revise',
      reviewNote: 'Increase spacing between DB nodes',
      actorUserId: 'user_reviewer_1',
    };
    await dispatcher.resumeWaitpoint('wpt_123', decision);
    expect(completedTokens).toEqual([{ tokenId: 'wpt_123', decision }]);

    await dispatcher.cancelRun('run_test_2');
    expect(canceledRuns).toEqual(['run_test_2']);

    expect(await dispatcher.getRunStatus('run_test_1')).toEqual({
      status: 'EXECUTING',
      isTerminal: false,
    });
    expect(await dispatcher.getRunStatus('run_test_2')).toEqual({
      status: 'FAILED',
      isTerminal: true,
      error: 'Upstream OpenRouter 503',
    });
  });

  test('returns runId with publicAccessToken: null when createReadToken fails transiently instead of leaking run', async () => {
    const mockSdk: TriggerSdkClient = {
      trigger: async () => ({ id: 'run_saved_despite_token_err' }),
      createPublicToken: async () => {
        throw new Error('Trigger auth endpoint 503');
      },
      completeToken: async () => ({}),
      cancelRun: async () => ({}),
      retrieveRun: async () => ({ status: 'EXECUTING' }),
    };

    const dispatcher = new TriggerJobDispatcher({ sdk: mockSdk });
    const res = await dispatcher.enqueueJob({
      jobId: 'job_tok_err_1',
      taskType: 'board-ai-generate',
      idempotencyKey: 'client-key-1',
      ownerId: 'org_a',
      isPremium: true,
      payload: { prompt: 'hello' },
    });

    expect(res).toEqual({
      mode: 'trigger',
      runId: 'run_saved_despite_token_err',
      queueName: 'ai-premium',
      publicAccessToken: null,
    });
  });
});

describe('LocalAsyncJobDispatcher & fallback factory (AC-DW-09)', () => {
  test('createDefaultJobDispatcher selects LocalAsyncJobDispatcher without key and TriggerJobDispatcher with key', () => {
    const localDispatcher = createDefaultJobDispatcher({});
    expect(localDispatcher.mode).toBe('local_async');
    expect(localDispatcher).toBeInstanceOf(LocalAsyncJobDispatcher);

    const cloudDispatcher = createDefaultJobDispatcher({
      TRIGGER_SECRET_KEY: 'example-trigger-secret-key-for-unit-test',
    });
    expect(cloudDispatcher.mode).toBe('trigger');
    expect(cloudDispatcher).toBeInstanceOf(TriggerJobDispatcher);
  });

  test('executes local task with Waitpoint revise -> merged loop end-to-end', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    const roundsExecuted: Array<{ round: number; reviewNote?: string }> = [];
    const tokenReadyPromises: Array<() => void> = [];
    const observedTokens: string[] = [];

    const waitForTokenCount = async (count: number) => {
      while (observedTokens.length < count) {
        await new Promise<void>((resolve) => {
          tokenReadyPromises.push(resolve);
        });
      }
    };

    dispatcher.registerHandler<{ prompt: string }>(
      'board-ai-generate',
      async (_payload, ctx) => {
        let round = 0;
        let reviewNote: string | undefined;

        while (true) {
          roundsExecuted.push({ round, reviewNote });
          const wp = ctx.createWaitpointToken();
          observedTokens.push(wp.tokenId);
          while (tokenReadyPromises.length > 0) {
            tokenReadyPromises.shift()?.();
          }

          const decisionResult = await wp.waitForDecision();
          if (!decisionResult.ok) {
            throw decisionResult.error;
          }
          if (decisionResult.output.action === 'revise') {
            round += 1;
            reviewNote = decisionResult.output.reviewNote;
            continue;
          }
          return { finalRound: round, outcome: decisionResult.output.action };
        }
      },
    );

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_local_wp_1',
      taskType: 'board-ai-generate',
      idempotencyKey: 'idem-local-1',
      ownerId: 'user_local_1',
      isPremium: false,
      payload: { prompt: 'Auth flow diagram' },
    });

    expect(enqueued.mode).toBe('local_async');
    expect(enqueued.queueName).toBe('local');
    expect(enqueued.publicAccessToken).toBeNull();
    expect(enqueued.runId).toBeTruthy();

    // Round 0 enters Waitpoint
    await waitForTokenCount(1);
    const waitingStatus = await dispatcher.getRunStatus(enqueued.runId!);
    expect(waitingStatus).toEqual({ status: 'WAITING', isTerminal: false });

    // Human rejects with reviewNote -> wakes Round 1
    await dispatcher.resumeWaitpoint(observedTokens[0], {
      action: 'revise',
      reviewNote: 'Split API gateway and auth service',
      actorUserId: 'user_local_1',
    });

    await waitForTokenCount(2);

    // Human merges Draft -> finishes run
    await dispatcher.resumeWaitpoint(observedTokens[1], {
      action: 'merged',
      actorUserId: 'user_local_1',
    });

    const finalStatus = await dispatcher.waitForRun(enqueued.runId!);
    expect(finalStatus).toEqual({ status: 'COMPLETED', isTerminal: true });
    expect(roundsExecuted).toEqual([
      { round: 0, reviewNote: undefined },
      { round: 1, reviewNote: 'Split API gateway and auth service' },
    ]);
  });

  test('cancelRun aborts a waiting local run cleanly', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });
    let tokenCreatedResolve!: () => void;
    const tokenCreated = new Promise<void>((resolve) => {
      tokenCreatedResolve = resolve;
    });

    dispatcher.registerHandler('board-ai-cluster', async (_payload, ctx) => {
      const wp = ctx.createWaitpointToken();
      tokenCreatedResolve();
      const res = await wp.waitForDecision();
      if (!res.ok) return;
    });

    const enqueued = await dispatcher.enqueueJob({
      jobId: 'job_local_cancel_1',
      taskType: 'board-ai-cluster',
      idempotencyKey: 'idem-local-cancel',
      ownerId: 'user_local_2',
      isPremium: false,
      payload: { items: [] },
    });

    await tokenCreated;
    await dispatcher.cancelRun(enqueued.runId!);
    const status = await dispatcher.waitForRun(enqueued.runId!);
    expect(status).toEqual({ status: 'CANCELED', isTerminal: true });
  });

  test('cancelRun before Waitpoint creation never hangs and runsById prunes settled runs beyond cap', async () => {
    const dispatcher = new LocalAsyncJobDispatcher({
      useGlobalRegistry: false,
      maxTrackedRuns: 15,
    });

    // 1. Pre-canceled waitpoint resolves immediately with canceled: true
    let releaseHandler!: () => void;
    const handlerGate = new Promise<void>((r) => {
      releaseHandler = r;
    });
    let waitpointOutcome: { ok: boolean; canceled?: boolean } | null = null;

    dispatcher.registerHandler('board-ai-generate', async (_payload, ctx) => {
      await handlerGate;
      const wp = ctx.createWaitpointToken();
      waitpointOutcome = await wp.waitForDecision();
    });

    const preCancel = await dispatcher.enqueueJob({
      jobId: 'job_precancel',
      taskType: 'board-ai-generate',
      idempotencyKey: 'idem-precancel',
      ownerId: 'user_1',
      isPremium: false,
      payload: {},
    });
    await dispatcher.cancelRun(preCancel.runId!);
    releaseHandler();
    const preStatus = await dispatcher.waitForRun(preCancel.runId!);
    expect(preStatus?.status).toBe('CANCELED');
    // Handler either exited before starting or got canceled immediately at waitpoint
    if (waitpointOutcome) {
      expect(waitpointOutcome).toMatchObject({ ok: false, canceled: true });
    }

    // Also direct createLocalWaitpointToken on an already-canceled runId resolves immediately
    const directWp = dispatcher.createLocalWaitpointToken(preCancel.runId!);
    const directOutcome = await directWp.waitForDecision();
    expect(directOutcome.ok).toBe(false);
    if (!directOutcome.ok) {
      expect(directOutcome.canceled).toBe(true);
    }

    // 2. Settled runs beyond maxTrackedRuns are pruned automatically
    dispatcher.registerHandler('asset-generate-image', async () => ({ ok: true }));
    const runIds: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const r = await dispatcher.enqueueJob({
        jobId: `job_prune_${i}`,
        taskType: 'asset-generate-image',
        idempotencyKey: `idem_prune_${i}`,
        ownerId: 'user_1',
        isPremium: true,
        payload: {},
      });
      runIds.push(r.runId!);
    }
    for (const id of runIds) {
      await dispatcher.waitForRun(id);
    }
    expect(dispatcher.getTrackedRunCount()).toBeLessThanOrEqual(15);
  });
});

describe('trigger/lib/internalApi HMAC-SHA256 signing & retries', () => {
  test('matches exact canonical HMAC-SHA256 contract for GET and POST requests', () => {
    const secret = 'test-webhook-secret-32-bytes-minimum';
    const timestamp = '1764900000000';

    // GET request: empty rawBody
    const getCanonical = buildInternalSignaturePayload(
      timestamp,
      'get',
      '/api/internal/ai-jobs/job_123/context?round=0',
      '',
    );
    expect(getCanonical).toBe('1764900000000.GET./api/internal/ai-jobs/job_123/context?round=0');

    const expectedGetHex = createHmac('sha256', secret).update(getCanonical, 'utf8').digest('hex');
    const getSig = signInternalRequest({
      secret,
      timestamp,
      method: 'GET',
      pathWithQuery: '/api/internal/ai-jobs/job_123/context?round=0',
      rawBody: '',
    });
    expect(getSig).toBe(`v1=${expectedGetHex}`);
    expect(getSig).toMatch(/^v1=[0-9a-f]{64}$/);

    // POST request: exact JSON rawBody
    const bodyStr = JSON.stringify({ commitKey: 'ck_1', round: 0 });
    const postHeaders = buildInternalAuthHeaders({
      secret,
      timestamp,
      method: 'POST',
      pathWithQuery: '/api/internal/ai-jobs/job_123/commit',
      rawBody: bodyStr,
    });

    const expectedPostCanonical = `1764900000000.POST./api/internal/ai-jobs/job_123/commit${bodyStr}`;
    const expectedPostSig = `v1=${createHmac('sha256', secret)
      .update(expectedPostCanonical, 'utf8')
      .digest('hex')}`;

    expect(postHeaders[INTERNAL_TRIGGER_TIMESTAMP_HEADER]).toBe(timestamp);
    expect(postHeaders[INTERNAL_TRIGGER_SIGNATURE_HEADER]).toBe(expectedPostSig);
  });

  test('retries transient 503 responses and aborts immediately on 401/404', async () => {
    let attempts = 0;
    const seenHeaders: Array<Record<string, string>> = [];

    const client = createInternalApiClient({
      baseUrl: 'https://api.example.test',
      secret: 'unit-test-secret',
      retryBaseDelayMs: 1,
      maxAttempts: 3,
      now: () => 1764900001234,
      fetchImpl: (async (_url, init) => {
        attempts += 1;
        seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
        if (attempts < 2) {
          return new Response(JSON.stringify({ error: 'temporary overload' }), { status: 503 });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            committedMode: 'draft',
            status: 'waiting_review',
            draftId: 'draft_1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    const committed = await client.commitJobResult('job_123', {
      commitKey: 'commit:job_123:r0',
      round: 0,
      kind: 'board-ai-generate',
      payload: { shapes: [] },
    });

    expect(attempts).toBe(2);
    expect(committed.committedMode).toBe('draft');
    expect(seenHeaders[0][INTERNAL_TRIGGER_TIMESTAMP_HEADER]).toBe('1764900001234');
    expect(seenHeaders[0][INTERNAL_TRIGGER_SIGNATURE_HEADER]).toMatch(/^v1=[0-9a-f]{64}$/);

    // Non-retryable 401 should throw AbortTaskRunError on first attempt
    let authAttempts = 0;
    const authFailClient = createInternalApiClient({
      baseUrl: 'https://api.example.test',
      secret: 'wrong-secret',
      retryBaseDelayMs: 1,
      maxAttempts: 3,
      fetchImpl: (async () => {
        authAttempts += 1;
        return new Response(JSON.stringify({ error: 'Invalid signature' }), { status: 401 });
      }) as typeof fetch,
    });

    await expect(authFailClient.fetchJobContext('job_123')).rejects.toBeInstanceOf(
      AbortTaskRunError,
    );
    expect(authAttempts).toBe(1);
  });
});

describe('trigger/lib/aiGatewayClient retryable vs abort semantics', () => {
  const testGatewayBaseUrl = 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech';

  test('throws AbortTaskRunError on 400/401/402/403 and retryable error with Retry-After on 429', async () => {
    await expect(
      callAiGatewayChat({
        baseUrl: testGatewayBaseUrl,
        token: 'nt_test_key',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: (async () => new Response('bad request', { status: 400 })) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(AbortTaskRunError);

    let caught: unknown;
    try {
      await callAiGatewayChat({
        baseUrl: testGatewayBaseUrl,
        token: 'nt_test_key',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              error_code: 'REQUEST_LIMIT_EXCEEDED',
              message: 'Rate limit exceeded',
            }),
            {
              status: 429,
              headers: { 'Retry-After': '3', 'Content-Type': 'application/json' },
            },
          )) as typeof fetch,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AiGatewayRetryableError);
    expect((caught as AiGatewayRetryableError).status).toBe(429);
    expect((caught as AiGatewayRetryableError).retryAfterMs).toBe(3000);
    expect((caught as AiGatewayRetryableError).errorCode).toBe('REQUEST_LIMIT_EXCEEDED');
  });

  test('streams SSE deltas via onChunk callback', async () => {
    const encoder = new TextEncoder();
    const sseBody = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n' +
              'data: {"choices":[{"delta":{"content":[{"type":"reasoning","summary":[{"text":"thinking"}]},{"type":"text","text":"world"}]}}]}\n\n' +
              'data: [DONE]\n\n',
          ),
        );
        controller.close();
      },
    });

    const chunks: string[] = [];
    const result = await callAiGatewayChat({
      baseUrl: testGatewayBaseUrl,
      token: 'nt_test_key',
      messages: [{ role: 'user', content: 'greet' }],
      onChunk: (chunk) => {
        chunks.push(chunk);
      },
      fetchImpl: (async () =>
        new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })) as typeof fetch,
    });

    expect(chunks).toEqual(['Hello ', 'world']);
    expect(result.content).toBe('Hello world');
  });
});
