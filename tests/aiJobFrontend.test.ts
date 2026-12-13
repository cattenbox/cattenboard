import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AI_JOB_STATUSES,
  AI_JOB_TASK_TYPES,
  type AiJobMetadataProgress,
  type AiJobPublicSummary,
} from '../shared/aiJobs';
import {
  AI_EXECUTION_MODE_HEADER,
  AiJobApiError,
  buildAiJobRequestHeaders,
  buildAsyncAiHeaders,
  buildSelectionToDiagramPayload,
  cancelAiJob,
  getAiJob,
  IDEMPOTENCY_KEY_HEADER,
  listBoardActiveAiJobs,
  listOwnerActiveAiJobs,
  parseAiActionResponse,
} from '../src/features/ai-jobs/aiJobApi';
import {
  AI_TEXT_PREVIEW_STREAM_KEY,
  buildRealtimeSyncMarker,
  extractCommittedModeFromJob,
  extractProgressFromRunMetadata,
  isTriggerTerminalRunStatus,
  joinAiTextPreviewStream,
  mapAiJobToCapsuleItem,
  shouldSyncTriggerJobFromRealtime,
  TRIGGER_TOKEN_REFRESH_INTERVAL_MS,
} from '../src/features/ai-jobs/useAiJobStream';
import {
  computeAiJobTransitions,
  deduplicateAiJobs,
  makeAiJobTransitionKey,
  mergeAiJobSummary,
} from '../src/features/ai-jobs/useActiveBoardAiJobs';
import {
  applyDirectAiUndo,
  computeClusterUndoTarget,
  DEFAULT_SNAPSHOT_VIEWPORT,
  deleteAiJobRetryDescriptor,
  extractDirectAiUndoTarget,
  isActivelyViewingBoardCanvas,
  loadAiJobRetryDescriptor,
  normalizeBoardSnapshot,
  resolveAsyncImageInsertAction,
  resolveNewBoardOpenPayload,
  resolveNewBoardRevision,
  saveAiJobRetryDescriptor,
  shouldNavigateToBoardForAiJob,
  shouldRefreshActiveAiJobsOnDraftEvent,
  shouldSyncDirectAiResultToOpenBoard,
} from '../src/features/ai-jobs/aiJobClientHelpers';
import type { BoardShape } from '../src/types';
import { rejectBoardDraft } from '../src/features/collaboration/draftApi';

function makeSummary(overrides: Partial<AiJobPublicSummary> = {}): AiJobPublicSummary {
  return {
    jobId: 'job_test_1',
    taskType: 'board-ai-generate',
    status: 'queued',
    mode: 'trigger',
    runId: 'run_abc123',
    publicAccessToken: 'tok_readonly_123',
    triggerApiUrl: 'https://api.trigger.dev',
    boardId: 'board_1',
    boardOwnerId: 'org_owner_1',
    draftId: null,
    currentStep: 0,
    totalSteps: 3,
    stepLabel: 'queued',
    revisionCount: 0,
    maxRevisions: 2,
    inputSummary: 'Create microservices diagram',
    resultRef: null,
    errorCode: null,
    errorMessage: null,
    createdAt: '2026-12-05T07:00:00.000Z',
    updatedAt: '2026-12-05T07:00:00.000Z',
    ...overrides,
  };
}

describe('aiJobApi headers, response parsing, and REST endpoints', () => {
  test('buildAsyncAiHeaders sets X-AI-Execution-Mode: async, Idempotency-Key, and cross-org safe headers', () => {
    const ownOrgHeaders = buildAsyncAiHeaders({
      bearerToken: 'jwt_123',
      callerOrgId: 'org_mine',
      boardOwnerId: 'org_mine',
      shareToken: 'share_abc',
      idempotencyKey: 'idem-fixed-1',
    });

    expect(ownOrgHeaders['Content-Type']).toBe('application/json');
    expect(ownOrgHeaders[AI_EXECUTION_MODE_HEADER]).toBe('async');
    expect(ownOrgHeaders[IDEMPOTENCY_KEY_HEADER]).toBe('idem-fixed-1');
    expect(ownOrgHeaders.Authorization).toBe('Bearer jwt_123');
    expect(ownOrgHeaders['X-Share-Token']).toBe('share_abc');
    expect(ownOrgHeaders['X-Workspace-Id']).toBe('org_mine');

    // Cross-org access: NEVER leak foreign boardOwnerId or caller org into X-Workspace-Id
    const foreignOrgHeaders = buildAsyncAiHeaders({
      bearerToken: 'jwt_123',
      callerOrgId: 'org_mine',
      boardOwnerId: 'org_foreign',
      shareToken: 'share_xyz',
    });

    expect(foreignOrgHeaders[AI_EXECUTION_MODE_HEADER]).toBe('async');
    expect(foreignOrgHeaders[IDEMPOTENCY_KEY_HEADER]).toBeTruthy();
    expect(foreignOrgHeaders['X-Share-Token']).toBe('share_xyz');
    expect(foreignOrgHeaders['X-Workspace-Id']).toBeUndefined();
  });

  test('buildAiJobRequestHeaders omits async headers for read-only polling calls', () => {
    const headers = buildAiJobRequestHeaders({
      bearerToken: 'jwt_poll',
      callerOrgId: 'org_a',
      boardOwnerId: 'org_a',
      shareToken: 'share_1',
    });

    expect(headers[AI_EXECUTION_MODE_HEADER]).toBeUndefined();
    expect(headers[IDEMPOTENCY_KEY_HEADER]).toBeUndefined();
    expect(headers.Authorization).toBe('Bearer jwt_poll');
    expect(headers['X-Share-Token']).toBe('share_1');
    expect(headers['X-Workspace-Id']).toBe('org_a');
  });

  test('parseAiActionResponse handles 202 Accepted async job and 200 OK legacy sync payload', async () => {
    const summary = makeSummary({ jobId: 'job_202', status: 'queued' });
    const asyncResp = new Response(
      JSON.stringify({ accepted: true, deduplicated: true, job: summary }),
      { status: 202, headers: { 'Content-Type': 'application/json' } },
    );

    const parsedAsync = await parseAiActionResponse<{ board?: unknown }>(asyncResp);
    expect(parsedAsync.kind).toBe('async');
    if (parsedAsync.kind === 'async') {
      expect(parsedAsync.accepted).toBe(true);
      expect(parsedAsync.deduplicated).toBe(true);
      expect(parsedAsync.job.jobId).toBe('job_202');
    }

    const syncResp = new Response(
      JSON.stringify({ board: { name: 'Legacy Board', diagram: { type: 'flowchart', nodes: [] } } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
    const parsedSync = await parseAiActionResponse<{ board?: { name?: string } }>(syncResp);
    expect(parsedSync.kind).toBe('sync');
    if (parsedSync.kind === 'sync') {
      expect(parsedSync.data.board?.name).toBe('Legacy Board');
    }
  });

  test('listBoardActiveAiJobs, listOwnerActiveAiJobs, getAiJob, and cancelAiJob propagate owner and X-Share-Token', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    const job = makeSummary({ jobId: 'job_remote_1', status: 'running' });

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method ?? 'GET',
        headers: (init?.headers ?? {}) as Record<string, string>,
      });

      if (url.includes('/ai-jobs/job_remote_1/cancel')) {
        return new Response(JSON.stringify({ ok: true, job: { ...job, status: 'canceled' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/ai-jobs/job_remote_1')) {
        return new Response(JSON.stringify({ job }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ jobs: [job] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const boardList = await listBoardActiveAiJobs('board/with space', {
      apiEndpoint: 'https://api.example.com/api/',
      getToken: async () => 'tok_user',
      boardOwnerId: 'org_owner_foreign',
      callerOrgId: 'org_caller',
      shareToken: 'share_secret',
      fetchImpl: mockFetch,
    });
    expect(boardList.jobs).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://api.example.com/api/boards/board%2Fwith%20space/ai-jobs?status=active&owner=org_owner_foreign',
    );
    expect(calls[0].headers['X-Share-Token']).toBe('share_secret');
    expect(calls[0].headers['X-Workspace-Id']).toBeUndefined();

    const ownerList = await listOwnerActiveAiJobs({
      apiEndpoint: 'https://api.example.com/api',
      getToken: async () => 'tok_user',
      callerOrgId: 'org_caller',
      fetchImpl: mockFetch,
    });
    expect(ownerList.jobs).toHaveLength(1);
    expect(calls[1].url).toBe('https://api.example.com/api/ai-jobs?status=active');
    expect(calls[1].headers['X-Workspace-Id']).toBe('org_caller');

    const single = await getAiJob('job_remote_1', {
      apiEndpoint: 'https://api.example.com/api',
      getToken: async () => 'tok_user',
      boardOwnerId: 'org_owner_foreign',
      shareToken: 'share_secret',
      fetchImpl: mockFetch,
    });
    expect(single.job.jobId).toBe('job_remote_1');
    expect(calls[2].url).toBe(
      'https://api.example.com/api/ai-jobs/job_remote_1?owner=org_owner_foreign',
    );

    const canceled = await cancelAiJob('job_remote_1', {
      apiEndpoint: 'https://api.example.com/api',
      getToken: async () => 'tok_user',
      boardOwnerId: 'org_owner_foreign',
      shareToken: 'share_secret',
      fetchImpl: mockFetch,
    });
    expect(canceled.ok).toBe(true);
    expect(canceled.job.status).toBe('canceled');
    expect(calls[3].method).toBe('POST');
    expect(calls[3].url).toBe(
      'https://api.example.com/api/ai-jobs/job_remote_1/cancel?owner=org_owner_foreign',
    );
  });

  test('getAiJob throws AiJobApiError on non-OK response', async () => {
    const failingFetch = (async () =>
      new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })) as unknown as typeof fetch;

    await expect(
      getAiJob('missing_job', {
        apiEndpoint: 'https://api.example.com/api',
        fetchImpl: failingFetch,
      }),
    ).rejects.toBeInstanceOf(AiJobApiError);
  });
});

describe('AiJobPublicSummary + Realtime metadata -> CapsuleJobItem mapping', () => {
  test('maps all 6 task types and all 7 statuses cleanly', () => {
    for (const taskType of AI_JOB_TASK_TYPES) {
      for (const status of AI_JOB_STATUSES) {
        const summary = makeSummary({
          jobId: `job_${taskType}_${status}`,
          taskType,
          status,
          currentStep: status === 'completed' ? 3 : 1,
          totalSteps: 3,
          stepLabel: status === 'running' ? 'checking_layout' : '',
          draftId: status === 'waiting_review' ? 'draft_99' : null,
          errorMessage: status === 'failed' || status === 'refunded' ? 'Upstream 503' : null,
        });

        const item = mapAiJobToCapsuleItem(summary);
        expect(item.jobId).toBe(summary.jobId);
        expect(item.taskType).toBe(taskType);
        expect(item.status).toBe(status);
        if (status === 'running') {
          // Machine step code in stepLabel should route to stepCode so i18n localizes it
          expect(item.stepCode).toBe('checking_layout');
          expect(item.stepLabel).toBeUndefined();
        }
        if (status === 'waiting_review') {
          expect(item.draftId).toBe('draft_99');
          expect(item.committedMode).toBe('draft');
        }
      }
    }
  });

  test('applies live Trigger.dev Realtime progress & stream preview when job is active', () => {
    const summary = makeSummary({
      taskType: 'board-ai-synthesize-article',
      status: 'queued',
      currentStep: 0,
      totalSteps: 3,
      stepLabel: 'queued',
    });

    const liveProgress = extractProgressFromRunMetadata({
      progress: {
        jobId: summary.jobId,
        taskType: 'board-ai-synthesize-article',
        status: 'running',
        step: 2,
        totalSteps: 3,
        stepCode: 'generating_llm',
        stepMessage: 'Writing architecture section…',
        revisionRound: 0,
        maxRevisions: 2,
        updatedAt: '2026-12-05T07:01:00.000Z',
      } satisfies AiJobMetadataProgress,
    });
    expect(liveProgress).not.toBeNull();

    const preview = joinAiTextPreviewStream({
      [AI_TEXT_PREVIEW_STREAM_KEY]: ['## Architecture\n', '- API Gateway\n', '- Trigger Worker'],
    });
    expect(preview).toBe('## Architecture\n- API Gateway\n- Trigger Worker');

    const item = mapAiJobToCapsuleItem(summary, {
      progress: liveProgress,
      streamPreviewText: preview,
      actorName: 'Alice',
    });

    expect(item.status).toBe('running');
    expect(item.currentStep).toBe(2);
    expect(item.totalSteps).toBe(3);
    expect(item.stepCode).toBe('generating_llm');
    expect(item.stepLabel).toBe('Writing architecture section…');
    expect(item.streamPreviewText).toBe(preview);
    expect(item.actorName).toBe('Alice');
  });

  test('delayed polling and realtime updates preserve the current review and final result', () => {
    const running = makeSummary({ status: 'running', currentStep: 1 });
    const review = makeSummary({ status: 'waiting_review', currentStep: 3, draftId: 'draft-1' });
    const progress: AiJobMetadataProgress = {
      jobId: running.jobId, taskType: running.taskType, status: 'running', step: 1,
      totalSteps: 3, revisionRound: 0, maxRevisions: 2, stepCode: 'generating_llm',
      updatedAt: running.updatedAt,
    };
    expect(mapAiJobToCapsuleItem(review, { progress }).status).toBe('waiting_review');
    expect(mergeAiJobSummary(review, running).status).toBe('waiting_review');
    const revised = { ...running, revisionCount: 1 };
    expect(mergeAiJobSummary(review, revised).status).toBe('running');
    expect(mergeAiJobSummary(revised, review).revisionCount).toBe(1);
    const completed = makeSummary({
      status: 'completed', revisionCount: 1, draftId: 'draft-1', resultRef: { reviewOutcome: 'merged' },
    });
    expect(mergeAiJobSummary(completed, revised)).toEqual(completed);
    expect(deduplicateAiJobs([completed, review, running])).toEqual([completed]);
  });

  test('a terminal job never shows an earlier review or generation label after refresh', () => {
    for (const status of ['completed', 'canceled', 'failed', 'refunded'] as const) {
      for (const stepLabel of ['waiting_review', 'Generating a diagram…']) {
        const item = mapAiJobToCapsuleItem(makeSummary({ status, stepLabel }));
        expect(item.stepLabel).toBeUndefined();
        expect(item.stepCode).toBeUndefined();
        expect(item.status).toBe(status);
      }
    }
  });

  test('authoritative terminal status and newer revision rounds are not overwritten by stale Realtime metadata', () => {
    const completedJob = makeSummary({
      status: 'completed',
      currentStep: 3,
      totalSteps: 3,
      resultRef: { committedMode: 'new_board', boardId: 'board_new_1' },
    });
    const staleRunningProgress: AiJobMetadataProgress = {
      jobId: completedJob.jobId,
      taskType: 'board-ai-generate',
      status: 'running',
      step: 2,
      totalSteps: 3,
      stepCode: 'checking_layout',
      revisionRound: 0,
      maxRevisions: 2,
      updatedAt: '2026-12-05T07:00:10.000Z',
    };

    const mappedCompleted = mapAiJobToCapsuleItem(completedJob, { progress: staleRunningProgress });
    expect(mappedCompleted.status).toBe('completed');
    expect(mappedCompleted.committedMode).toBe('new_board');
    expect(extractCommittedModeFromJob(completedJob)).toBe('new_board');

    // Draft rejected -> resumed to round 1 running; stale round 0 waiting_review metadata must be ignored
    const resumedRound1Job = makeSummary({
      status: 'running',
      revisionCount: 1,
      maxRevisions: 2,
      currentStep: 1,
      totalSteps: 3,
      stepLabel: 'revising',
    });
    const staleRound0Waiting: AiJobMetadataProgress = {
      jobId: resumedRound1Job.jobId,
      taskType: 'board-ai-generate',
      status: 'waiting_review',
      step: 3,
      totalSteps: 3,
      stepCode: 'waiting_review',
      revisionRound: 0,
      maxRevisions: 2,
      draftId: 'draft_1',
      committedMode: 'draft',
      updatedAt: '2026-12-05T07:00:30.000Z',
    };

    const mappedResumed = mapAiJobToCapsuleItem(resumedRound1Job, { progress: staleRound0Waiting });
    expect(mappedResumed.status).toBe('running');
    expect(mappedResumed.revisionCount).toBe(1);
    expect(mappedResumed.stepCode).toBe('revising');
  });

  test('recognizes Trigger terminal run statuses and deduplicates/merges job summaries safely', () => {
    expect(isTriggerTerminalRunStatus('COMPLETED')).toBe(true);
    expect(isTriggerTerminalRunStatus('FAILED')).toBe(true);
    expect(isTriggerTerminalRunStatus('CANCELED')).toBe(true);
    expect(isTriggerTerminalRunStatus('EXECUTING')).toBe(false);
    expect(isTriggerTerminalRunStatus('WAITING')).toBe(false);

    const initial = makeSummary({
      jobId: 'job_merge',
      publicAccessToken: 'tok_initial',
      status: 'queued',
      createdAt: '2026-12-05T07:00:00.000Z',
    });
    const pollUpdate = makeSummary({
      jobId: 'job_merge',
      publicAccessToken: null,
      status: 'completed',
      resultRef: { committedMode: 'asset', asset: { assetId: 'asset_1' } },
      createdAt: '2026-12-05T07:00:00.000Z',
    });

    const merged = mergeAiJobSummary(initial, pollUpdate);
    expect(merged.status).toBe('completed');
    expect(merged.publicAccessToken).toBe('tok_initial');
    expect(merged.resultRef).toEqual({ committedMode: 'asset', asset: { assetId: 'asset_1' } });

    const deduped = deduplicateAiJobs([
      initial,
      makeSummary({ jobId: 'job_newer', createdAt: '2026-12-05T07:05:00.000Z' }),
      pollUpdate,
    ]);
    expect(deduped.map((j) => j.jobId)).toEqual(['job_newer', 'job_merge']);
    expect(deduped[1].status).toBe('completed');
  });
});

describe('Selection-to-diagram payload builder (Audit Finding A7)', () => {
  test('includes boardId, boardOwnerId, shareToken, preferDraft alongside text, diagramType, and language', () => {
    const payload = buildSelectionToDiagramPayload({
      text: 'User signs in -> API verifies JWT -> Returns session',
      diagramType: 'sequence',
      language: 'zh',
      workspaceId: 'org_ws_1',
      projectId: 'proj_1',
      boardId: 'board_42',
      boardOwnerId: 'org_board_owner',
      shareToken: 'share_tok_99',
      preferDraft: true,
    });

    expect(payload).toEqual({
      text: 'User signs in -> API verifies JWT -> Returns session',
      diagramType: 'sequence',
      language: 'zh',
      workspaceId: 'org_ws_1',
      projectId: 'proj_1',
      boardId: 'board_42',
      boardOwnerId: 'org_board_owner',
      shareToken: 'share_tok_99',
      preferDraft: true,
    });

    const minimal = buildSelectionToDiagramPayload({
      text: 'A -> B',
      boardId: '   ',
      boardOwnerId: null,
      shareToken: undefined,
    });
    expect(minimal).toEqual({ text: 'A -> B' });
  });

  test('src/App.tsx uses buildSelectionToDiagramPayload and async headers for /articles/ai-selection-to-diagram', () => {
    const appSource = readFileSync(resolve(import.meta.dir, '../src/App.tsx'), 'utf-8');
    const idx = appSource.indexOf('/articles/ai-selection-to-diagram');
    expect(idx).toBeGreaterThan(-1);
    const snippet = appSource.slice(Math.max(0, idx - 600), idx + 250);
    expect(snippet).toContain('buildSelectionToDiagramPayload');
    expect(snippet).toContain('buildAsyncAiHeaders');
    expect(snippet).toContain('boardId');
    expect(snippet).toContain('boardOwnerId');
    expect(snippet).toContain('shareToken');
    expect(snippet).toContain('preferDraft');
  });
});

describe('draftApi.rejectBoardDraft Waitpoint resume fields', () => {
  test('preserves resumedJob and autoRevisionExhausted from POST /drafts/:draftId/reject', async () => {
    const resumedJob = makeSummary({
      jobId: 'job_waitpoint_1',
      status: 'running',
      revisionCount: 1,
      maxRevisions: 2,
      draftId: 'draft_55',
      stepLabel: 'revising',
    });

    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(
        JSON.stringify({
          ok: true,
          draft: {
            draftId: 'draft_55',
            boardId: 'board_1',
            status: 'changes_requested',
            reviewNote: 'Split DB into primary + replica',
            title: 'System Diagram',
            summary: '',
            actorType: 'ai_builtin',
            actorName: 'Cattenbox AI',
            baseRevision: 4,
            createdAt: '2026-12-05T07:00:00.000Z',
            updatedAt: '2026-12-05T07:02:00.000Z',
          },
          resumedJob,
          autoRevisionExhausted: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await rejectBoardDraft(
      'board_1',
      'draft_55',
      { reviewNote: 'Split DB into primary + replica', discard: false },
      {
        apiEndpoint: 'https://api.example.com/api',
        getToken: async () => 'jwt_reviewer',
        boardOwnerId: 'org_owner',
        callerOrgId: 'org_other',
        shareToken: 'share_tok',
        fetchImpl: mockFetch,
      },
    );

    expect(capturedUrl).toBe(
      'https://api.example.com/api/boards/board_1/drafts/draft_55/reject?owner=org_owner',
    );
    expect(capturedHeaders['X-Share-Token']).toBe('share_tok');
    expect(capturedHeaders['X-Workspace-Id']).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.draft.status).toBe('changes_requested');
    expect(result.resumedJob?.jobId).toBe('job_waitpoint_1');
    expect(result.resumedJob?.revisionCount).toBe(1);
    expect(result.autoRevisionExhausted).toBe(false);
  });

  test('surfaces autoRevisionExhausted: true with null resumedJob when revision limit is reached', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          draft: {
            draftId: 'draft_55',
            boardId: 'board_1',
            status: 'changes_requested',
            reviewNote: 'Third revision request',
            title: 'System Diagram',
            summary: '',
            actorType: 'ai_builtin',
            actorName: 'Cattenbox AI',
            baseRevision: 4,
            createdAt: '2026-12-05T07:00:00.000Z',
            updatedAt: '2026-12-05T07:05:00.000Z',
          },
          resumedJob: null,
          autoRevisionExhausted: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    const result = await rejectBoardDraft(
      'board_1',
      'draft_55',
      { reviewNote: 'Third revision request', discard: false },
      {
        apiEndpoint: 'https://api.example.com/api',
        getToken: async () => 'jwt_reviewer',
        fetchImpl: mockFetch,
      },
    );

    expect(result.resumedJob).toBeNull();
    expect(result.autoRevisionExhausted).toBe(true);
  });
});

// ── PR #74 Wave A3 Regression Tests ──

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('PR #74 A3.1: React 19 batching-safe computeAiJobTransitions & deduplication', () => {
  test('fires settled and reopened transitions deterministically outside setState updaters and deduplicates repeated polls', () => {
    const runningJob = makeSummary({
      jobId: 'job_r19_1',
      status: 'running',
      revisionCount: 0,
      draftId: null,
    });

    // Step 1: Job arrives as running
    const step1 = computeAiJobTransitions(
      new Map(),
      new Map([[runningJob.jobId, runningJob]]),
      new Set(),
    );
    expect(step1.settled).toHaveLength(0);
    expect(step1.reopenedJobIds).toEqual(['job_r19_1']);

    // Step 2: Same running snapshot polled again -> deduplicated (no duplicate reopen)
    const step2 = computeAiJobTransitions(
      new Map([[runningJob.jobId, runningJob]]),
      new Map([[runningJob.jobId, runningJob]]),
      step1.nextHandledKeys,
    );
    expect(step2.settled).toHaveLength(0);
    expect(step2.reopenedJobIds).toEqual([]);

    // Step 3: Transitions running -> waiting_review (round 0, draft_1) -> fires settled + un-dismisses
    const waitingRound0 = makeSummary({
      ...runningJob,
      status: 'waiting_review',
      revisionCount: 0,
      draftId: 'draft_1',
    });
    const step3 = computeAiJobTransitions(
      new Map([[runningJob.jobId, runningJob]]),
      new Map([[waitingRound0.jobId, waitingRound0]]),
      step2.nextHandledKeys,
    );
    expect(step3.settled).toHaveLength(1);
    expect(step3.settled[0].job.status).toBe('waiting_review');
    expect(step3.settled[0].previousStatus).toBe('running');
    expect(step3.settled[0].isInitialDiscovery).toBe(false);
    expect(step3.reopenedJobIds).toEqual(['job_r19_1']);

    // Step 4: Repeated poll of same waiting_review round 0 -> deduplicated!
    const step4 = computeAiJobTransitions(
      new Map([[waitingRound0.jobId, waitingRound0]]),
      new Map([[waitingRound0.jobId, waitingRound0]]),
      step3.nextHandledKeys,
    );
    expect(step4.settled).toHaveLength(0);
    expect(step4.reopenedJobIds).toEqual([]);

    // Step 5: Draft rejected -> Waitpoint resumes to running (round 1) -> reopenedJobIds un-dismisses capsule!
    const reopenedRound1 = makeSummary({
      ...waitingRound0,
      status: 'running',
      revisionCount: 1,
      draftId: 'draft_1',
    });
    const step5 = computeAiJobTransitions(
      new Map([[waitingRound0.jobId, waitingRound0]]),
      new Map([[reopenedRound1.jobId, reopenedRound1]]),
      step4.nextHandledKeys,
    );
    expect(step5.settled).toHaveLength(0);
    expect(step5.reopenedJobIds).toEqual(['job_r19_1']);

    // Step 6: Round 1 finishes -> waiting_review (round 1) -> fires settled again because revisionCount changed!
    const waitingRound1 = makeSummary({
      ...reopenedRound1,
      status: 'waiting_review',
      revisionCount: 1,
      draftId: 'draft_1',
    });
    const step6 = computeAiJobTransitions(
      new Map([[reopenedRound1.jobId, reopenedRound1]]),
      new Map([[waitingRound1.jobId, waitingRound1]]),
      step5.nextHandledKeys,
    );
    expect(step6.settled).toHaveLength(1);
    expect(step6.settled[0].job.revisionCount).toBe(1);
    expect(step6.settled[0].previousStatus).toBe('running');
    expect(step6.settled[0].transitionKey).toBe(makeAiJobTransitionKey(waitingRound1));

    // Step 7: Also fires settled for failed, refunded, canceled, and completed, and tracks initialDiscovery
    const failedJob = makeSummary({ jobId: 'job_fail', status: 'failed' });
    const discoveredWaiting = makeSummary({
      jobId: 'job_reload_draft',
      status: 'waiting_review',
      draftId: 'draft_reload',
    });
    const step7 = computeAiJobTransitions(
      new Map(),
      [failedJob, discoveredWaiting],
      new Set(),
      new Set(['job_reload_draft']),
    );
    expect(step7.settled).toHaveLength(2);
    const failEvt = step7.settled.find((s) => s.job.jobId === 'job_fail');
    const reloadEvt = step7.settled.find((s) => s.job.jobId === 'job_reload_draft');
    expect(failEvt?.isInitialDiscovery).toBe(false);
    expect(reloadEvt?.isInitialDiscovery).toBe(true);
    expect(reloadEvt?.previousStatus).toBeNull();
  });

  test('useActiveBoardAiJobs does not populate side-effect queues inside setJobsMap updater', () => {
    const source = readFileSync(
      resolve(import.meta.dir, '../src/features/ai-jobs/useActiveBoardAiJobs.ts'),
      'utf-8',
    );
    expect(source).not.toContain('settledQueue');
    expect(source).toContain('computeAiJobTransitions(');
    expect(source).toContain('prevJobsRef');
    expect(source).toContain('handledTransitionKeysRef');
  });
});

describe('PR #74 A3.2: Trigger Realtime boundary sync, 10m token refresh & draft_event sync', () => {
  test('shouldSyncTriggerJobFromRealtime detects terminal run and progress boundary transitions cleanly', () => {
    expect(
      shouldSyncTriggerJobFromRealtime({
        jobStatus: 'running',
        jobRevisionCount: 0,
        jobDraftId: null,
        realtimeRunStatus: 'EXECUTING',
        progressStatus: 'running',
        progressRevisionRound: 0,
        progressDraftId: null,
      }).shouldSync,
    ).toBe(false);

    const terminalRes = shouldSyncTriggerJobFromRealtime({
      jobStatus: 'running',
      jobRevisionCount: 0,
      jobDraftId: null,
      realtimeRunStatus: 'COMPLETED',
      progressStatus: 'running',
      progressRevisionRound: 0,
      progressDraftId: null,
    });
    expect(terminalRes.shouldSync).toBe(true);
    expect(terminalRes.hitTriggerTerminal).toBe(true);

    const waitingRes = shouldSyncTriggerJobFromRealtime({
      jobStatus: 'running',
      jobRevisionCount: 0,
      jobDraftId: null,
      realtimeRunStatus: 'WAITING',
      progressStatus: 'waiting_review',
      progressRevisionRound: 0,
      progressDraftId: 'draft_42',
    });
    expect(waitingRes.shouldSync).toBe(true);
    expect(waitingRes.hitProgressBoundary).toBe(true);

    expect(
      buildRealtimeSyncMarker({
        jobId: 'job_1',
        realtimeRunStatus: 'COMPLETED',
        progressStatus: 'completed',
        progressRevisionRound: 1,
        progressDraftId: 'draft_1',
      }),
    ).toBe('job_1:COMPLETED:completed:1:draft_1');

    // Token refresh interval must be strictly below Trigger.dev's 15-minute publicAccessToken TTL
    expect(TRIGGER_TOKEN_REFRESH_INTERVAL_MS).toBeGreaterThanOrEqual(8 * 60 * 1000);
    expect(TRIGGER_TOKEN_REFRESH_INTERVAL_MS).toBeLessThanOrEqual(12 * 60 * 1000);
  });

  test('shouldRefreshActiveAiJobsOnDraftEvent refreshes collaborators on changes_requested, ready_for_review, merged, and discarded', () => {
    expect(shouldRefreshActiveAiJobsOnDraftEvent('changes_requested')).toBe(true);
    expect(shouldRefreshActiveAiJobsOnDraftEvent('ready_for_review')).toBe(true);
    expect(shouldRefreshActiveAiJobsOnDraftEvent('merged')).toBe(true);
    expect(shouldRefreshActiveAiJobsOnDraftEvent('discarded')).toBe(true);
    expect(shouldRefreshActiveAiJobsOnDraftEvent('created')).toBe(false);
    expect(shouldRefreshActiveAiJobsOnDraftEvent('updated')).toBe(false);
  });

  test('useAiJobStream sets lastSyncMarkerRef only after getAiJob succeeds and uses primitive dependencies', () => {
    const source = readFileSync(
      resolve(import.meta.dir, '../src/features/ai-jobs/useAiJobStream.ts'),
      'utf-8',
    );
    const getAiJobIdx = source.indexOf('const res = await getAiJob(jobId, scopeRef.current);');
    const setMarkerIdx = source.indexOf('lastSyncMarkerRef.current = marker;');
    expect(getAiJobIdx).toBeGreaterThan(-1);
    expect(setMarkerIdx).toBeGreaterThan(getAiJobIdx);
    expect(source).toContain('TRIGGER_TOKEN_REFRESH_INTERVAL_MS');
  });
});

describe('PR #74 A3.3: Async new_board revision preservation & viewport normalization (no 409 board_conflict)', () => {
  test('resolveNewBoardOpenPayload preserves server revision and guarantees valid viewport fallback', () => {
    // Case 1: Server resultRef includes revision & snapshot missing viewport
    const payloadWithMissingViewport = resolveNewBoardOpenPayload(
      {
        committedMode: 'new_board',
        boardId: 'board_async_1',
        revision: 1,
        snapshot: {
          version: 1,
          boardId: 'board_async_1',
          workspaceId: 'org_1',
          projectId: 'proj_1',
          name: 'System Architecture',
          savedAt: '2026-12-05T10:00:00.000Z',
          language: 'en',
          shapes: [],
          // viewport intentionally omitted!
        },
      },
      { workspaceId: 'org_1', projectId: 'proj_1', language: 'en' },
    );
    expect(payloadWithMissingViewport.boardId).toBe('board_async_1');
    expect(payloadWithMissingViewport.revision).toBe(1);
    expect(payloadWithMissingViewport.isPersistedOnServer).toBe(true);
    expect(payloadWithMissingViewport.snapshot?.viewport).toEqual(DEFAULT_SNAPSHOT_VIEWPORT);

    // Case 2: Revision nested under resultRef.board.revision
    expect(
      resolveNewBoardRevision({
        committedMode: 'new_board',
        boardId: 'board_async_2',
        board: { boardId: 'board_async_2', revision: 3 },
      }),
    ).toBe(3);

    // Case 3: Committed new_board with boardId but omitted explicit revision defaults to 1 (never 0!)
    expect(
      resolveNewBoardRevision({
        committedMode: 'new_board',
        boardId: 'board_async_3',
      }),
    ).toBe(1);

    // Case 4: Unpersisted legacy sync payload without committedMode/persisted/revision keeps revision undefined
    expect(
      resolveNewBoardRevision({
        board: { name: 'Unsaved local sync board' },
      }),
    ).toBeUndefined();

    // Case 5: normalizeBoardSnapshot preserves valid viewport and falls back on malformed viewport
    const validSnap = normalizeBoardSnapshot({
      version: 1,
      boardId: 'b_valid',
      shapes: [],
      viewport: { scale: 1.5, position: { x: 120, y: -40 } },
    });
    expect(validSnap?.viewport).toEqual({ scale: 1.5, position: { x: 120, y: -40 } });

    const brokenViewportSnap = normalizeBoardSnapshot({
      version: 1,
      boardId: 'b_broken',
      shapes: [],
      viewport: { scale: Number.NaN, position: null },
    });
    expect(brokenViewportSnap?.viewport).toEqual(DEFAULT_SNAPSHOT_VIEWPORT);
  });

  test('HomeGenerationBox passes result.revision into onOpenBoard', () => {
    const homeGenSource = readFileSync(
      resolve(import.meta.dir, '../src/features/home/components/HomeGenerationBox.tsx'),
      'utf-8',
    );
    expect(homeGenSource).toContain('onOpenBoard(result.boardId, result.snapshot, result.revision)');
    expect(homeGenSource).not.toContain('onOpenBoard(result.boardId, result.snapshot)');
  });
});

describe('PR #74 A3.4: Route/board-active guard prevents background WS leak on /app while enabling capsule navigation', () => {
  test('blocks background openBoardById on /app even if currentBoardId still holds an old ID, and requires navigation on click', () => {
    // User navigated away from board_1 to /app -> boardRouteActive is false
    const onAppWithStaleBoardId = {
      boardRouteActive: false,
      currentBoardId: 'board_1',
      currentBoardOwnerId: 'org_1',
      targetBoardId: 'board_1',
      targetBoardOwnerId: 'org_1',
    };
    expect(isActivelyViewingBoardCanvas(onAppWithStaleBoardId)).toBe(false);
    expect(shouldSyncDirectAiResultToOpenBoard(onAppWithStaleBoardId)).toBe(false);
    expect(shouldNavigateToBoardForAiJob(onAppWithStaleBoardId)).toBe(true);

    // User navigated away and currentBoardId was cleared
    const onAppCleared = {
      boardRouteActive: false,
      currentBoardId: '',
      currentBoardOwnerId: undefined,
      targetBoardId: 'board_1',
      targetBoardOwnerId: 'org_1',
    };
    expect(shouldSyncDirectAiResultToOpenBoard(onAppCleared)).toBe(false);
    expect(shouldNavigateToBoardForAiJob(onAppCleared)).toBe(true);

    // User is viewing a DIFFERENT board_2
    const onDifferentBoard = {
      boardRouteActive: true,
      currentBoardId: 'board_2',
      currentBoardOwnerId: 'org_1',
      targetBoardId: 'board_1',
      targetBoardOwnerId: 'org_1',
    };
    expect(shouldSyncDirectAiResultToOpenBoard(onDifferentBoard)).toBe(false);
    expect(shouldNavigateToBoardForAiJob(onDifferentBoard)).toBe(true);

    // User is viewing same boardId under a DIFFERENT owner
    const onDifferentOwner = {
      boardRouteActive: true,
      currentBoardId: 'board_1',
      currentBoardOwnerId: 'org_mine',
      targetBoardId: 'board_1',
      targetBoardOwnerId: 'org_foreign',
    };
    expect(shouldSyncDirectAiResultToOpenBoard(onDifferentOwner)).toBe(false);
    expect(shouldNavigateToBoardForAiJob(onDifferentOwner)).toBe(true);

    // User IS actively viewing board_1 under matching owner
    const onMatchingBoard = {
      boardRouteActive: true,
      currentBoardId: 'board_1',
      currentBoardOwnerId: 'org_1',
      targetBoardId: 'board_1',
      targetBoardOwnerId: 'org_1',
    };
    expect(isActivelyViewingBoardCanvas(onMatchingBoard)).toBe(true);
    expect(shouldSyncDirectAiResultToOpenBoard(onMatchingBoard)).toBe(true);
    expect(shouldNavigateToBoardForAiJob(onMatchingBoard)).toBe(false);
  });
});

describe('PR #74 A3.5: Safe cluster & direct-write undo (no undoHistory fallback)', () => {
  const sticky1Original: BoardShape = {
    id: 'sticky-1',
    type: 'sticky',
    x: 40,
    y: 50,
    width: 180,
    height: 120,
    fill: '#fef08a',
    text: 'Auth bug',
  };
  const sticky2Original: BoardShape = {
    id: 'sticky-2',
    type: 'sticky',
    x: 260,
    y: 60,
    width: 180,
    height: 120,
    fill: '#fef08a',
    text: 'SSO timeout',
    frameId: 'existing-frame-0',
  };
  const clusterFrame: BoardShape = {
    id: 'cluster-frame-1',
    type: 'frame',
    x: 500,
    y: 300,
    width: 480,
    height: 300,
    title: 'Authentication',
  };
  const sticky1Clustered: BoardShape = {
    ...sticky1Original,
    x: 520,
    y: 360,
    frameId: 'cluster-frame-1',
  };
  const sticky2Clustered: BoardShape = {
    ...sticky2Original,
    x: 720,
    y: 360,
    frameId: 'cluster-frame-1',
  };

  test('applyDirectAiUndo removes cluster frames AND restores original sticky positions & frameId in one update', () => {
    const job = makeSummary({
      taskType: 'board-ai-cluster',
      status: 'completed',
      boardId: 'board_1',
      boardOwnerId: 'org_1',
      resultRef: {
        committedMode: 'direct',
        boardId: 'board_1',
        boardOwnerId: 'org_1',
        addedShapeIds: ['cluster-frame-1'],
        previousShapesById: {
          'sticky-1': { x: 40, y: 50, width: 180, height: 120, frameId: null },
          'sticky-2': { x: 260, y: 60, width: 180, height: 120, frameId: 'existing-frame-0' },
        },
      },
    });

    const target = extractDirectAiUndoTarget(job);
    const result = applyDirectAiUndo(
      [clusterFrame, sticky1Clustered, sticky2Clustered],
      target,
      {
        boardRouteActive: true,
        currentBoardId: 'board_1',
        currentBoardOwnerId: 'org_1',
      },
    );

    expect(result.applied).toBe(true);
    expect(result.removedCount).toBe(1);
    expect(result.restoredCount).toBe(2);
    expect(result.shapes.map((s) => s.id)).toEqual(['sticky-1', 'sticky-2']);
    const restored1 = result.shapes.find((s) => s.id === 'sticky-1') as Extract<BoardShape, { type: 'sticky' }>;
    const restored2 = result.shapes.find((s) => s.id === 'sticky-2') as Extract<BoardShape, { type: 'sticky' }>;
    expect(restored1.x).toBe(40);
    expect(restored1.y).toBe(50);
    expect(restored1.frameId).toBeUndefined();
    expect(restored2.x).toBe(260);
    expect(restored2.y).toBe(60);
    expect(restored2.frameId).toBe('existing-frame-0');
  });

  test('computeClusterUndoTarget captures added frames and moved stickies accurately', () => {
    const target = computeClusterUndoTarget(
      [sticky1Original, sticky2Original],
      [clusterFrame, sticky1Clustered, sticky2Clustered],
      { boardId: 'board_1', boardOwnerId: 'org_1' },
    );
    expect(target.addedShapeIds).toEqual(['cluster-frame-1']);
    expect(target.previousShapesById).toEqual({
      'sticky-1': { x: 40, y: 50, width: 180, height: 120, frameId: null },
      'sticky-2': { x: 260, y: 60, width: 180, height: 120, frameId: 'existing-frame-0' },
    });
  });

  test('applyDirectAiUndo does nothing on mismatched boardId, mismatched owner, inactive route, or missing target shapes', () => {
    const target = {
      boardId: 'board_1',
      boardOwnerId: 'org_1',
      addedShapeIds: ['cluster-frame-1'],
      previousShapesById: {
        'sticky-1': { x: 40, y: 50, frameId: null },
      },
    };
    const currentShapes = [clusterFrame, sticky1Clustered];

    // Mismatched boardId
    expect(
      applyDirectAiUndo(currentShapes, target, {
        boardRouteActive: true,
        currentBoardId: 'board_2',
        currentBoardOwnerId: 'org_1',
      }).applied,
    ).toBe(false);

    // Mismatched boardOwnerId
    expect(
      applyDirectAiUndo(currentShapes, target, {
        boardRouteActive: true,
        currentBoardId: 'board_1',
        currentBoardOwnerId: 'org_other',
      }).applied,
    ).toBe(false);

    // Inactive board route (/app)
    expect(
      applyDirectAiUndo(currentShapes, target, {
        boardRouteActive: false,
        currentBoardId: 'board_1',
        currentBoardOwnerId: 'org_1',
      }).applied,
    ).toBe(false);

    // Target shapes already deleted / missing -> applied: false (never falls back to undoHistory!)
    expect(
      applyDirectAiUndo(
        [sticky2Original],
        {
          boardId: 'board_1',
          boardOwnerId: 'org_1',
          addedShapeIds: ['nonexistent-shape'],
        },
        {
          boardRouteActive: true,
          currentBoardId: 'board_1',
          currentBoardOwnerId: 'org_1',
        },
      ).applied,
    ).toBe(false);

    // Verify src/App.tsx undoDirectAiWrite NEVER falls back to undoHistory()
    const appSource = readFileSync(resolve(import.meta.dir, '../src/App.tsx'), 'utf-8');
    const undoStart = appSource.indexOf('const undoDirectAiWrite = useCallback(');
    const undoEnd = appSource.indexOf('const showAiDirectWriteUndoToast = useCallback(');
    expect(undoStart).toBeGreaterThan(-1);
    expect(undoEnd).toBeGreaterThan(undoStart);
    const undoBlock = appSource.slice(undoStart, undoEnd);
    expect(undoBlock).toContain('applyDirectAiUndo');
    expect(undoBlock).not.toContain('undoHistory');
  });
});

describe('PR #74 A3.6: Async ImageInsertModal originating target isolation & reload-safe retry descriptors', () => {
  test('isolates canvas image insertion to exact originating (boardOwnerId, boardId) and never mutates another board', () => {
    const canvasTarget = {
      surface: 'canvas' as const,
      boardId: 'board_A',
      boardOwnerId: 'org_1',
    };

    // Still on board_A (editable) -> insert onto canvas
    expect(
      resolveAsyncImageInsertAction({
        target: canvasTarget,
        boardRouteActive: true,
        currentBoardId: 'board_A',
        currentBoardOwnerId: 'org_1',
        collabReadOnly: false,
        mountedArticleIds: new Set(),
      }),
    ).toEqual({ action: 'insert_canvas' });

    // Switched to board_B -> DO NOT insert onto board_B, show toast instead
    expect(
      resolveAsyncImageInsertAction({
        target: canvasTarget,
        boardRouteActive: true,
        currentBoardId: 'board_B',
        currentBoardOwnerId: 'org_1',
        collabReadOnly: false,
        mountedArticleIds: new Set(),
      }),
    ).toEqual({ action: 'toast_saved_to_library' });

    // Navigated to /app -> DO NOT insert, show toast instead
    expect(
      resolveAsyncImageInsertAction({
        target: canvasTarget,
        boardRouteActive: false,
        currentBoardId: 'board_A',
        currentBoardOwnerId: 'org_1',
        collabReadOnly: false,
        mountedArticleIds: new Set(),
      }),
    ).toEqual({ action: 'toast_saved_to_library' });

    // Became read-only viewer -> DO NOT mutate canvas
    expect(
      resolveAsyncImageInsertAction({
        target: canvasTarget,
        boardRouteActive: true,
        currentBoardId: 'board_A',
        currentBoardOwnerId: 'org_1',
        collabReadOnly: true,
        mountedArticleIds: new Set(),
      }),
    ).toEqual({ action: 'toast_saved_to_library' });
  });

  test('routes article image insertion strictly to exact mounted articleId and toasts when switched away', () => {
    const articleTarget = {
      surface: 'article' as const,
      articleId: 'article_1',
    };

    // Exact article_1 still mounted -> insert into article_1
    expect(
      resolveAsyncImageInsertAction({
        target: articleTarget,
        boardRouteActive: false,
        currentBoardId: '',
        collabReadOnly: false,
        mountedArticleIds: new Set(['article_1']),
      }),
    ).toEqual({ action: 'insert_article', articleId: 'article_1' });

    // Switched to article_2 -> DO NOT mutate article_2, show toast instead
    expect(
      resolveAsyncImageInsertAction({
        target: articleTarget,
        boardRouteActive: false,
        currentBoardId: '',
        collabReadOnly: false,
        mountedArticleIds: new Set(['article_2']),
      }),
    ).toEqual({ action: 'toast_saved_to_library' });

    // Left article editor completely -> show toast instead
    expect(
      resolveAsyncImageInsertAction({
        target: articleTarget,
        boardRouteActive: true,
        currentBoardId: 'board_1',
        collabReadOnly: false,
        mountedArticleIds: new Set(),
      }),
    ).toEqual({ action: 'toast_saved_to_library' });

    // Originated from AssetLibrary directly (no insert target) -> action 'none'
    expect(
      resolveAsyncImageInsertAction({
        target: undefined,
        boardRouteActive: false,
        currentBoardId: '',
        collabReadOnly: false,
        mountedArticleIds: new Set(['article_1']),
      }),
    ).toEqual({ action: 'none' });
  });

  test('serializable retry descriptors persist and round-trip across simulated page.reload()', () => {
    const storage = createMemoryStorage();
    saveAiJobRetryDescriptor(
      'job_cluster_reload',
      {
        taskType: 'board-ai-cluster',
        items: [
          { id: 's1', type: 'sticky', text: 'API Latency' },
          { id: 's2', type: 'sticky', text: 'DB Indexing' },
        ],
        boardId: 'board_99',
        boardOwnerId: 'org_1',
        preferDraft: true,
      },
      storage,
    );

    const loaded = loadAiJobRetryDescriptor('job_cluster_reload', storage);
    expect(loaded).toEqual({
      taskType: 'board-ai-cluster',
      items: [
        { id: 's1', type: 'sticky', text: 'API Latency' },
        { id: 's2', type: 'sticky', text: 'DB Indexing' },
      ],
      boardId: 'board_99',
      boardOwnerId: 'org_1',
      preferDraft: true,
    });

    deleteAiJobRetryDescriptor('job_cluster_reload', storage);
    expect(loadAiJobRetryDescriptor('job_cluster_reload', storage)).toBeNull();
  });
});
