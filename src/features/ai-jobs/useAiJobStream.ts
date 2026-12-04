import { useEffect, useMemo, useRef } from 'react';
import { useRealtimeRunWithStreams } from '@trigger.dev/react-hooks';
import {
  AI_JOB_COMMITTED_MODES,
  AI_JOB_STEP_CODES,
  isAiJobStatus,
  isAiJobTaskType,
  isTerminalAiJobStatus,
  type AiJobCommittedMode,
  type AiJobMetadataProgress,
  type AiJobPublicSummary,
  type AiJobStatus,
  type AiJobStepCode,
} from '../../../shared/aiJobs';
import type { CapsuleJobItem } from '@/components/ai-jobs/AiJobProgressCapsule';
import {
  DEFAULT_TRIGGER_API_URL,
  getAiJob,
  type AiJobApiScopeOptions,
} from './aiJobApi';

export const AI_TEXT_PREVIEW_STREAM_KEY = 'ai-text-preview';
export const LOCAL_ASYNC_POLL_INTERVAL_MS = 1000;
export const REALTIME_ERROR_FALLBACK_POLL_MS = 2500;

const TRIGGER_TERMINAL_RUN_STATUSES = new Set([
  'COMPLETED',
  'FAILED',
  'CANCELED',
  'CRASHED',
  'SYSTEM_FAILURE',
  'INTERRUPTED',
  'TIMED_OUT',
  'EXPIRED',
]);

export type AiJobLiveOverlay = {
  progress: AiJobMetadataProgress | null;
  streamPreviewText: string;
  realtimeError: Error | null;
};

export type UseAiJobStreamOptions = AiJobApiScopeOptions & {
  enabled?: boolean;
  canCancel?: boolean;
  actorName?: string | null;
  localPollIntervalMs?: number;
  fallbackPollIntervalMs?: number;
  onJobUpdated?: (job: AiJobPublicSummary) => void;
};

export type UseAiJobStreamResult = {
  job: AiJobPublicSummary | null;
  capsuleItem: CapsuleJobItem | null;
  progress: AiJobMetadataProgress | null;
  streamPreviewText: string;
  realtimeError: Error | null;
};

function isAiJobStepCode(value: unknown): value is AiJobStepCode {
  return typeof value === 'string' && (AI_JOB_STEP_CODES as readonly string[]).includes(value);
}

function isAiJobCommittedMode(value: unknown): value is AiJobCommittedMode {
  return (
    typeof value === 'string' &&
    (AI_JOB_COMMITTED_MODES as readonly string[]).includes(value)
  );
}

export function isTriggerTerminalRunStatus(status: unknown): boolean {
  return typeof status === 'string' && TRIGGER_TERMINAL_RUN_STATUSES.has(status.toUpperCase());
}

export function extractProgressFromRunMetadata(
  metadata: unknown,
): AiJobMetadataProgress | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const raw = (metadata as Record<string, unknown>).progress;
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (!isAiJobStatus(p.status)) return null;
  const step = typeof p.step === 'number' && Number.isFinite(p.step) ? p.step : 0;
  const totalSteps =
    typeof p.totalSteps === 'number' && Number.isFinite(p.totalSteps) ? p.totalSteps : 3;
  const revisionRound =
    typeof p.revisionRound === 'number' && Number.isFinite(p.revisionRound)
      ? p.revisionRound
      : 0;
  const maxRevisions =
    typeof p.maxRevisions === 'number' && Number.isFinite(p.maxRevisions)
      ? p.maxRevisions
      : 2;

  return {
    jobId: typeof p.jobId === 'string' ? p.jobId : '',
    taskType: isAiJobTaskType(p.taskType) ? p.taskType : 'board-ai-generate',
    status: p.status,
    step,
    totalSteps,
    stepCode: isAiJobStepCode(p.stepCode) ? p.stepCode : 'generating_llm',
    ...(typeof p.stepMessage === 'string' ? { stepMessage: p.stepMessage } : {}),
    revisionRound,
    maxRevisions,
    ...(typeof p.layoutIssueCount === 'number' ? { layoutIssueCount: p.layoutIssueCount } : {}),
    ...(typeof p.draftId === 'string' ? { draftId: p.draftId } : {}),
    ...(isAiJobCommittedMode(p.committedMode) ? { committedMode: p.committedMode } : {}),
    updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : new Date().toISOString(),
  };
}

export function joinAiTextPreviewStream(
  streams: Record<string, unknown> | undefined,
  maxLength = 4000,
): string {
  if (!streams) return '';
  const chunks = streams[AI_TEXT_PREVIEW_STREAM_KEY];
  if (!Array.isArray(chunks) || chunks.length === 0) return '';
  const joined = chunks
    .filter((chunk): chunk is string => typeof chunk === 'string')
    .join('');
  if (joined.length <= maxLength) return joined;
  return joined.slice(joined.length - maxLength);
}

export function extractCommittedModeFromJob(
  job: AiJobPublicSummary,
  progress?: AiJobMetadataProgress | null,
): AiJobCommittedMode | null {
  if (progress?.committedMode && isAiJobCommittedMode(progress.committedMode)) {
    return progress.committedMode;
  }
  const refMode = job.resultRef?.committedMode;
  if (isAiJobCommittedMode(refMode)) {
    return refMode;
  }
  if (job.status === 'waiting_review' || job.draftId) {
    return 'draft';
  }
  return null;
}

function shouldApplyLiveProgress(
  job: AiJobPublicSummary,
  progress: AiJobMetadataProgress | null | undefined,
): progress is AiJobMetadataProgress {
  if (!progress) return false;
  // Authoritative terminal status from whiteboard-api always wins.
  if (isTerminalAiJobStatus(job.status)) return false;
  // Never let stale metadata from an earlier revision round overwrite a newer reject/resume round.
  if (progress.revisionRound < job.revisionCount) return false;
  // Same round: avoid regressing a running job back to queued.
  if (
    progress.revisionRound === job.revisionCount &&
    job.status === 'running' &&
    progress.status === 'queued'
  ) {
    return false;
  }
  return true;
}

export function mapAiJobToCapsuleItem(
  job: AiJobPublicSummary,
  live?: {
    progress?: AiJobMetadataProgress | null;
    streamPreviewText?: string | null;
    actorName?: string | null;
    canCancel?: boolean;
  },
): CapsuleJobItem {
  const effectiveProgress = shouldApplyLiveProgress(job, live?.progress) ? live?.progress : null;

  const status: AiJobStatus = effectiveProgress ? effectiveProgress.status : job.status;
  const currentStep = effectiveProgress ? effectiveProgress.step : job.currentStep;
  const totalSteps = effectiveProgress ? effectiveProgress.totalSteps : job.totalSteps;
  const revisionCount = effectiveProgress
    ? Math.max(job.revisionCount, effectiveProgress.revisionRound)
    : job.revisionCount;
  const maxRevisions = effectiveProgress ? effectiveProgress.maxRevisions : job.maxRevisions;

  // Distinguish machine step codes (localized by AiJobProgressCapsule) vs explicit human labels.
  let stepCode: string | undefined = effectiveProgress?.stepCode;
  let stepLabel: string | undefined = effectiveProgress?.stepMessage?.trim() || undefined;

  if (!stepCode && !stepLabel) {
    const rawStepLabel = job.stepLabel?.trim();
    if (rawStepLabel) {
      if (isAiJobStepCode(rawStepLabel)) {
        stepCode = rawStepLabel;
      } else {
        stepLabel = rawStepLabel;
      }
    }
  }

  const draftId =
    job.draftId ??
    effectiveProgress?.draftId ??
    (typeof job.resultRef?.draftId === 'string' ? job.resultRef.draftId : null);

  const committedMode = extractCommittedModeFromJob(job, effectiveProgress);
  const streamPreviewText = live?.streamPreviewText?.trim() ? live.streamPreviewText : undefined;
  const actorName =
    live?.actorName ??
    (typeof job.resultRef?.actorName === 'string' ? job.resultRef.actorName : null);

  return {
    jobId: job.jobId,
    taskType: job.taskType,
    status,
    currentStep,
    totalSteps,
    ...(stepCode ? { stepCode } : {}),
    ...(stepLabel ? { stepLabel } : {}),
    ...(streamPreviewText ? { streamPreviewText } : {}),
    revisionCount,
    maxRevisions,
    draftId,
    boardId: job.boardId,
    boardOwnerId: job.boardOwnerId,
    committedMode,
    errorMessage: job.errorMessage,
    actorName,
    canCancel: live?.canCancel ?? true,
  };
}

export function useAiJobStream(
  job: AiJobPublicSummary | null,
  options: UseAiJobStreamOptions = {},
): UseAiJobStreamResult {
  const {
    apiEndpoint,
    getToken,
    fetchImpl,
    boardOwnerId,
    shareToken,
    callerOrgId,
    enabled = true,
    canCancel = true,
    actorName,
    localPollIntervalMs = LOCAL_ASYNC_POLL_INTERVAL_MS,
    fallbackPollIntervalMs = REALTIME_ERROR_FALLBACK_POLL_MS,
    onJobUpdated,
  } = options;

  const onJobUpdatedRef = useRef(onJobUpdated);
  onJobUpdatedRef.current = onJobUpdated;

  const scopeRef = useRef<AiJobApiScopeOptions>({
    apiEndpoint,
    getToken,
    fetchImpl,
    boardOwnerId,
    shareToken,
    callerOrgId,
  });
  scopeRef.current = {
    apiEndpoint,
    getToken,
    fetchImpl,
    boardOwnerId: boardOwnerId ?? job?.boardOwnerId ?? undefined,
    shareToken,
    callerOrgId,
  };

  const isTriggerMode = Boolean(
    enabled &&
      job &&
      job.mode === 'trigger' &&
      job.runId &&
      job.publicAccessToken &&
      !isTerminalAiJobStatus(job.status),
  );

  const realtime = useRealtimeRunWithStreams<
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    any,
    { 'ai-text-preview': string }
  >(isTriggerMode && job?.runId ? job.runId : undefined, {
    accessToken: isTriggerMode ? (job?.publicAccessToken ?? undefined) : undefined,
    baseURL: job?.triggerApiUrl?.trim() || DEFAULT_TRIGGER_API_URL,
    enabled: isTriggerMode,
    stopOnCompletion: true,
  });

  const progress = useMemo(
    () => extractProgressFromRunMetadata(realtime.run?.metadata),
    [realtime.run?.metadata],
  );

  const streamPreviewText = useMemo(
    () => joinAiTextPreviewStream(realtime.streams as Record<string, unknown> | undefined),
    [realtime.streams],
  );

  const realtimeError = isTriggerMode ? (realtime.error ?? null) : null;
  const runStatus = realtime.run?.status;

  // One-shot authoritative sync when Trigger run transitions to terminal or progress hits waiting_review / terminal
  const lastSyncMarkerRef = useRef<string>('');
  useEffect(() => {
    if (!enabled || !job || !apiEndpoint) return;
    if (!isTriggerMode) return;

    const hitTriggerTerminal = isTriggerTerminalRunStatus(runStatus);
    const hitProgressBoundary =
      Boolean(progress) &&
      (progress!.status === 'waiting_review' || isTerminalAiJobStatus(progress!.status)) &&
      (progress!.status !== job.status ||
        progress!.revisionRound !== job.revisionCount ||
        (progress!.draftId && progress!.draftId !== job.draftId));

    if (!hitTriggerTerminal && !hitProgressBoundary) return;

    const marker = `${job.jobId}:${String(runStatus ?? '')}:${progress?.status ?? ''}:${progress?.revisionRound ?? 0}:${progress?.draftId ?? ''}`;
    if (lastSyncMarkerRef.current === marker) return;
    lastSyncMarkerRef.current = marker;

    let cancelled = false;
    void getAiJob(job.jobId, scopeRef.current)
      .then((res) => {
        if (!cancelled && res.job) {
          onJobUpdatedRef.current?.(res.job);
        }
      })
      .catch(() => {
        // Fallback polling below will retry if Realtime is errored.
      });

    return () => {
      cancelled = true;
    };
  }, [apiEndpoint, enabled, isTriggerMode, job, progress, runStatus]);

  // Polling:
  // 1) local_async mode (or Trigger job missing runId/publicAccessToken): every 1000ms while queued/running
  // 2) Trigger mode with Realtime error: lightweight fallback poll every 2500ms while queued/running
  const isActivelyRunning = Boolean(job && (job.status === 'queued' || job.status === 'running'));
  const needsLocalPoll = Boolean(enabled && job && apiEndpoint && isActivelyRunning && !isTriggerMode);
  const needsErrorFallbackPoll = Boolean(
    enabled && job && apiEndpoint && isActivelyRunning && isTriggerMode && realtimeError,
  );
  const pollIntervalMs = needsLocalPoll
    ? localPollIntervalMs
    : needsErrorFallbackPoll
      ? fallbackPollIntervalMs
      : null;

  useEffect(() => {
    if (!job || pollIntervalMs === null) return;
    let cancelled = false;
    let inFlight = false;

    const pollOnce = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const res = await getAiJob(job.jobId, scopeRef.current);
        if (!cancelled && res.job) {
          onJobUpdatedRef.current?.(res.job);
        }
      } catch {
        // Transient network error; retry on next tick.
      } finally {
        inFlight = false;
      }
    };

    const timer = window.setInterval(() => {
      void pollOnce();
    }, pollIntervalMs);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [job?.jobId, pollIntervalMs]);

  const capsuleItem = useMemo(() => {
    if (!job) return null;
    return mapAiJobToCapsuleItem(job, {
      progress,
      streamPreviewText,
      actorName,
      canCancel,
    });
  }, [actorName, canCancel, job, progress, streamPreviewText]);

  return {
    job,
    capsuleItem,
    progress,
    streamPreviewText,
    realtimeError,
  };
}

export type AiJobStreamSubscriberProps = UseAiJobStreamOptions & {
  job: AiJobPublicSummary;
  onOverlayChange: (jobId: string, overlay: AiJobLiveOverlay) => void;
};

/**
 * Headless per-job subscriber component so a parent managing N concurrent AI jobs
 * can subscribe each active job to Trigger.dev Realtime / local_async polling
 * without violating React's Rules of Hooks.
 */
export function AiJobStreamSubscriber({
  job,
  onOverlayChange,
  ...options
}: AiJobStreamSubscriberProps) {
  const { progress, streamPreviewText, realtimeError } = useAiJobStream(job, options);
  const onOverlayChangeRef = useRef(onOverlayChange);
  onOverlayChangeRef.current = onOverlayChange;

  useEffect(() => {
    onOverlayChangeRef.current(job.jobId, {
      progress,
      streamPreviewText,
      realtimeError,
    });
  }, [job.jobId, progress, realtimeError, streamPreviewText]);

  return null;
}
