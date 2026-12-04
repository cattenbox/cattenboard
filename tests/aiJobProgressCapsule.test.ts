import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AiJobProgressCapsule,
  computeCapsuleProgressPercent,
  resolveCapsuleStepLabel,
  resolveCapsuleTaskTitle,
  type CapsuleJobItem,
} from '../src/components/ai-jobs/AiJobProgressCapsule';
import { messages } from '../src/i18n';

function makeJob(overrides: Partial<CapsuleJobItem> = {}): CapsuleJobItem {
  return {
    jobId: 'job_1',
    taskType: 'board-ai-generate',
    status: 'running',
    currentStep: 2,
    totalSteps: 3,
    stepCode: 'generating_llm',
    ...overrides,
  };
}

describe('AiJobProgressCapsule component', () => {
  test('has zero @trigger.dev/* imports so it remains cleanly props-driven', () => {
    const source = readFileSync(
      resolve(import.meta.dir, '../src/components/ai-jobs/AiJobProgressCapsule.tsx'),
      'utf-8',
    );
    expect(source).not.toContain('@trigger.dev/');
  });

  test('renders nothing when jobs list is empty', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [],
        t: messages.en,
      }),
    );
    expect(html).toBe('');
  });

  test('renders queued state with accessibility roles, glass-strong styling, reduced-motion classes, and cancel CTA', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [
          makeJob({
            status: 'queued',
            currentStep: 0,
            totalSteps: 3,
            stepCode: 'queued',
            actorName: 'Alice',
          }),
        ],
        t: messages.en,
        onCancelJob: () => {},
      }),
    );

    expect(html).toContain('data-testid="ai-job-progress-capsule"');
    expect(html).toContain('data-status="queued"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('fixed bottom-4 right-4 z-[58]');
    expect(html).toContain('glass-strong');
    expect(html).toContain('border-[color:var(--line-strong)]');
    expect(html).toContain('motion-reduce:animate-none');
    expect(html).toContain('motion-reduce:transition-none');
    expect(html).toContain('data-testid="ai-job-capsule-toggle"');
    expect(html).toContain('data-testid="ai-job-step-badge"');
    expect(html).toContain('0/3');
    expect(html).toContain(messages.en.aiJobTaskBoardGenerate);
    expect(html).toContain(messages.en.aiJobStepQueued);
    expect(html).toContain(messages.en.aiJobActorPrefix('Alice'));
    expect(html).toContain('data-testid="ai-job-cancel-button"');
    expect(html).toContain(messages.en.aiJobCancel);
  });

  test('renders running state with live stream preview, revision badge, and split-pane offset', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [
          makeJob({
            status: 'running',
            taskType: 'board-ai-synthesize-article',
            currentStep: 2,
            totalSteps: 3,
            stepCode: 'revising',
            revisionCount: 1,
            maxRevisions: 2,
            streamPreviewText: '## Architecture Overview\n1. Gateway\n2. Durable Worker',
            canCancel: true,
          }),
        ],
        t: messages.zh,
        splitPaneOpen: true,
        onCancelJob: () => {},
      }),
    );

    expect(html).toContain('data-status="running"');
    expect(html).toContain('right:calc(var(--split-pane-w, 480px) + 16px)');
    expect(html).toContain(messages.zh.aiJobTaskBoardSynthesizeArticle);
    expect(html).toContain('2/3');
    expect(html).toContain('data-testid="ai-job-revision-badge"');
    expect(html).toContain(messages.zh.aiJobRevisionBadge(1, 2));
    expect(html).toContain(messages.zh.aiJobStepRevising);
    expect(html).toContain('data-testid="ai-job-stream-toggle"');
    expect(html).toContain('data-testid="ai-job-stream-preview"');
    expect(html).toContain('Architecture Overview');
    expect(html).toContain('data-testid="ai-job-cancel-button"');
  });

  test('hides cancel button when canCancel is false and respects explicit rightOffsetPx', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [makeJob({ status: 'running', canCancel: false })],
        t: messages.en,
        rightOffsetPx: 504,
        onCancelJob: () => {},
      }),
    );

    expect(html).toContain('right:504px');
    expect(html).not.toContain('data-testid="ai-job-cancel-button"');
  });

  test('renders waiting_review state with Review Draft CTA and dismiss button in EN & ZH', () => {
    const job = makeJob({
      status: 'waiting_review',
      currentStep: 3,
      totalSteps: 3,
      stepCode: 'waiting_review',
      draftId: 'draft_42',
      committedMode: 'draft',
    });

    const htmlEn = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [job],
        t: messages.en,
        onReviewDraft: () => {},
        onDismissJob: () => {},
      }),
    );
    expect(htmlEn).toContain('data-status="waiting_review"');
    expect(htmlEn).toContain('data-testid="ai-job-review-draft-button"');
    expect(htmlEn).toContain(messages.en.aiJobReviewDraft);
    expect(htmlEn).toContain('data-testid="ai-job-dismiss-button"');
    expect(htmlEn).toContain('emerald-');

    const htmlZh = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [job],
        t: messages.zh,
        onReviewDraft: () => {},
        onDismissJob: () => {},
      }),
    );
    expect(htmlZh).toContain(messages.zh.aiJobReviewDraft);
    expect(htmlZh).toContain(messages.zh.aiJobStepWaitingReview);
  });

  test('renders completed state with View Result and conditional Undo button for direct commits', () => {
    const directJob = makeJob({
      status: 'completed',
      currentStep: 3,
      totalSteps: 3,
      stepCode: 'completed',
      committedMode: 'direct',
    });

    const directHtml = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [directJob],
        t: messages.en,
        onOpenResult: () => {},
        onUndoDirectResult: () => {},
        onDismissJob: () => {},
      }),
    );
    expect(directHtml).toContain('data-status="completed"');
    expect(directHtml).toContain('data-testid="ai-job-open-result-button"');
    expect(directHtml).toContain(messages.en.aiJobViewResult);
    expect(directHtml).toContain('data-testid="ai-job-undo-button"');
    expect(directHtml).toContain(messages.en.aiJobUndoDirect);
    expect(directHtml).toContain('data-testid="ai-job-dismiss-button"');

    const assetHtml = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [
          makeJob({
            status: 'completed',
            taskType: 'asset-generate-image',
            committedMode: 'asset',
          }),
        ],
        t: messages.zh,
        onOpenResult: () => {},
        onUndoDirectResult: () => {},
        onDismissJob: () => {},
      }),
    );
    expect(assetHtml).toContain(messages.zh.aiJobViewResult);
    expect(assetHtml).not.toContain('data-testid="ai-job-undo-button"');
  });

  test('renders refunded state with explicit reassurance pill, Retry button, and Dismiss button', () => {
    const refundedJob = makeJob({
      status: 'refunded',
      currentStep: 1,
      totalSteps: 3,
      stepCode: 'failed',
      errorMessage: 'OpenRouter upstream timed out after 3 retries.',
    });

    const htmlEn = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [refundedJob],
        t: messages.en,
        onRetryJob: () => {},
        onDismissJob: () => {},
      }),
    );
    expect(htmlEn).toContain('data-status="refunded"');
    expect(htmlEn).toContain('data-testid="ai-job-refunded-pill"');
    expect(htmlEn).toContain(messages.en.aiJobRefundedBadge);
    expect(htmlEn).toContain('OpenRouter upstream timed out after 3 retries.');
    expect(htmlEn).toContain('data-testid="ai-job-retry-button"');
    expect(htmlEn).toContain(messages.en.aiJobRetry);
    expect(htmlEn).toContain('data-testid="ai-job-dismiss-button"');

    const htmlZh = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs: [refundedJob],
        t: messages.zh,
        onRetryJob: () => {},
        onDismissJob: () => {},
      }),
    );
    expect(htmlZh).toContain(messages.zh.aiJobRefundedBadge);
    expect(htmlZh).toContain(messages.zh.aiJobRetry);
  });

  test('renders multi-job switcher badge and minimized pill cleanly', () => {
    const jobs: CapsuleJobItem[] = [
      makeJob({
        jobId: 'job_a',
        taskType: 'board-ai-generate',
        status: 'running',
        currentStep: 2,
        totalSteps: 3,
      }),
      makeJob({
        jobId: 'job_b',
        taskType: 'asset-generate-image',
        status: 'waiting_review',
        currentStep: 3,
        totalSteps: 3,
      }),
    ];

    const expandedHtml = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs,
        t: messages.en,
      }),
    );
    expect(expandedHtml).toContain('data-minimized="false"');
    expect(expandedHtml).toContain('data-testid="ai-job-multi-badge"');
    expect(expandedHtml).toContain(messages.en.aiJobQueueCount(2));
    expect(expandedHtml).toContain('data-testid="ai-job-tab-job_a"');
    expect(expandedHtml).toContain('data-testid="ai-job-tab-job_b"');

    const minimizedHtml = renderToStaticMarkup(
      React.createElement(AiJobProgressCapsule, {
        jobs,
        minimized: true,
        t: messages.zh,
      }),
    );
    expect(minimizedHtml).toContain('data-minimized="true"');
    expect(minimizedHtml).toContain('data-testid="ai-job-capsule-toggle"');
    expect(minimizedHtml).toContain('data-testid="ai-job-multi-badge"');
    expect(minimizedHtml).toContain(messages.zh.aiJobQueueCount(2));
  });

  test('helpers resolve all task types, step codes, and progress percentages accurately', () => {
    const taskTypes = [
      'board-ai-generate',
      'board-ai-cluster',
      'board-ai-synthesize-article',
      'article-selection-to-diagram',
      'article-generate-document',
      'asset-generate-image',
    ] as const;

    for (const taskType of taskTypes) {
      expect(resolveCapsuleTaskTitle(taskType, messages.en).length).toBeGreaterThan(0);
      expect(resolveCapsuleTaskTitle(taskType, messages.zh).length).toBeGreaterThan(0);
    }

    expect(
      resolveCapsuleStepLabel(makeJob({ stepLabel: 'Custom step message', stepCode: 'queued' }), messages.en),
    ).toBe('Custom step message');
    expect(
      resolveCapsuleStepLabel(makeJob({ stepLabel: undefined, stepCode: 'checking_layout' }), messages.en),
    ).toBe(messages.en.aiJobStepCheckingLayout);
    expect(
      resolveCapsuleStepLabel(makeJob({ stepLabel: undefined, stepCode: undefined, status: 'refunded' }), messages.zh),
    ).toBe(messages.zh.aiJobRefundedNotice);

    expect(computeCapsuleProgressPercent(makeJob({ status: 'queued', currentStep: 0, totalSteps: 3 }))).toBe(8);
    expect(computeCapsuleProgressPercent(makeJob({ status: 'running', currentStep: 2, totalSteps: 3 }))).toBe(67);
    expect(computeCapsuleProgressPercent(makeJob({ status: 'waiting_review', currentStep: 3, totalSteps: 3 }))).toBe(100);
    expect(computeCapsuleProgressPercent(makeJob({ status: 'completed', currentStep: 3, totalSteps: 3 }))).toBe(100);
  });
});

describe('i18n EN/ZH parity for AI Jobs Progress Capsule', () => {
  function assertParity(enVal: unknown, zhVal: unknown, path: string): void {
    expect(typeof zhVal, `Type mismatch at ${path}`).toBe(typeof enVal);

    if (typeof enVal === 'string') {
      expect(enVal.trim().length, `Empty EN string at ${path}`).toBeGreaterThan(0);
      expect((zhVal as string).trim().length, `Empty ZH string at ${path}`).toBeGreaterThan(0);
      return;
    }

    if (typeof enVal === 'function') {
      expect((zhVal as Function).length, `Function arity mismatch at ${path}`).toBe(enVal.length);
      return;
    }

    if (Array.isArray(enVal)) {
      expect(Array.isArray(zhVal), `Expected array at ${path}`).toBe(true);
      expect((zhVal as unknown[]).length, `Array length mismatch at ${path}`).toBe(enVal.length);
      enVal.forEach((item, idx) => {
        assertParity(item, (zhVal as unknown[])[idx], `${path}[${idx}]`);
      });
      return;
    }

    if (enVal && typeof enVal === 'object') {
      const enObj = enVal as Record<string, unknown>;
      const zhObj = zhVal as Record<string, unknown>;
      const enKeys = Object.keys(enObj).sort();
      const zhKeys = Object.keys(zhObj).sort();
      expect(zhKeys, `Key mismatch at ${path}`).toEqual(enKeys);
      for (const key of enKeys) {
        assertParity(enObj[key], zhObj[key], `${path}.${key}`);
      }
    }
  }

  test('messages.en and messages.zh maintain 100% key, type, and function parity including all aiJob* keys', () => {
    assertParity(messages.en, messages.zh, 'messages');

    const aiJobKeys = [
      'aiJobCapsuleAriaLabel',
      'aiJobTaskBoardGenerate',
      'aiJobTaskBoardCluster',
      'aiJobTaskBoardSynthesizeArticle',
      'aiJobTaskSelectionToDiagram',
      'aiJobTaskGenerateDocument',
      'aiJobTaskGenerateImage',
      'aiJobStatusQueued',
      'aiJobStatusRunning',
      'aiJobStatusWaitingReview',
      'aiJobStatusCompleted',
      'aiJobStatusFailed',
      'aiJobStatusRefunded',
      'aiJobStatusCanceled',
      'aiJobStepQueued',
      'aiJobStepLoadingContext',
      'aiJobStepGeneratingLlm',
      'aiJobStepBuildingShapes',
      'aiJobStepCheckingLayout',
      'aiJobStepFixingLayout',
      'aiJobStepUploadingAsset',
      'aiJobStepCommitting',
      'aiJobStepWaitingReview',
      'aiJobStepRevising',
      'aiJobStepCompleted',
      'aiJobStepFailed',
      'aiJobStepCanceled',
      'aiJobLiveOutput',
      'aiJobShowLiveOutput',
      'aiJobHideLiveOutput',
      'aiJobMinimize',
      'aiJobExpand',
      'aiJobDismiss',
      'aiJobCancel',
      'aiJobCanceling',
      'aiJobReviewDraft',
      'aiJobViewResult',
      'aiJobUndoDirect',
      'aiJobRetry',
      'aiJobRefundedBadge',
      'aiJobRefundedNotice',
      'aiJobFailedNotice',
      'aiJobCanceledNotice',
    ] as const;

    for (const key of aiJobKeys) {
      expect(messages.en[key].trim().length).toBeGreaterThan(0);
      expect(messages.zh[key].trim().length).toBeGreaterThan(0);
    }

    expect(messages.en.aiJobRevisionBadge(1, 2)).toBe('Revision #1/2');
    expect(messages.zh.aiJobRevisionBadge(1, 2)).toBe('修订 #1/2');
    expect(messages.en.aiJobRevisionBadge(2)).toBe('Revision #2');
    expect(messages.zh.aiJobRevisionBadge(2)).toBe('修订 #2');
    expect(messages.en.aiJobQueueCount(1)).toBe('1 task');
    expect(messages.en.aiJobQueueCount(3)).toBe('3 tasks');
    expect(messages.zh.aiJobQueueCount(3)).toBe('3 个任务');
  });
});
