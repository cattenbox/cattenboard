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
  extractCommittedModeFromJob,
  extractProgressFromRunMetadata,
  isTriggerTerminalRunStatus,
  joinAiTextPreviewStream,
  mapAiJobToCapsuleItem,
} from '../src/features/ai-jobs/useAiJobStream';
import {
  deduplicateAiJobs,
  mergeAiJobSummary,
} from '../src/features/ai-jobs/useActiveBoardAiJobs';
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
