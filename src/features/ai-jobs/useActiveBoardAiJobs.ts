import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isStaleAiJobUpdate,
  isTerminalAiJobStatus,
  type AiJobPublicSummary,
} from '../../../shared/aiJobs';
import type { CapsuleJobItem } from '@/components/ai-jobs/AiJobProgressCapsule';
import {
  cancelAiJob,
  listBoardActiveAiJobs,
  listOwnerActiveAiJobs,
  type AiJobApiScopeOptions,
} from './aiJobApi';
import {
  deleteAiJobRetryDescriptor,
  saveAiJobRetryDescriptor,
  type AiJobRetryDescriptor,
} from './aiJobClientHelpers';
import {
  mapAiJobToCapsuleItem,
  type AiJobLiveOverlay,
} from './useAiJobStream';

export type AiJobSettledMeta = {
  isInitialDiscovery: boolean;
  previousStatus: AiJobPublicSummary['status'] | null;
};

export type AiJobSettledListener = (
  job: AiJobPublicSummary,
  meta: AiJobSettledMeta,
) => void;

export type UseActiveBoardAiJobsOptions = AiJobApiScopeOptions & {
  /** Active boardId when currently viewing a board route; null/undefined on Home/Assets. */
  boardId?: string | null;
  /** Whether the user is currently signed in. */
  isSignedIn: boolean;
  /** Whether the caller can cancel jobs (e.g. false for read-only board viewers). */
  canCancel?: boolean;
  /** One-shot callback invoked when a tracked job settles into waiting_review / completed / refunded / canceled. */
  onJobSettled?: AiJobSettledListener;
};

export type EnqueueAiJobOptions = {
  onRetry?: () => void;
  retryDescriptor?: AiJobRetryDescriptor;
};

export type AiJobSettledTransition = {
  job: AiJobPublicSummary;
  previousStatus: AiJobPublicSummary['status'] | null;
  isInitialDiscovery: boolean;
  transitionKey: string;
};

export type AiJobTransitionsResult = {
  settled: AiJobSettledTransition[];
  reopenedJobIds: string[];
  nextHandledKeys: Set<string>;
};

const SETTLED_STATUSES = new Set<AiJobPublicSummary['status']>([
  'waiting_review',
  'completed',
  'failed',
  'refunded',
  'canceled',
]);

export function makeAiJobTransitionKey(job: AiJobPublicSummary): string {
  return `${job.jobId}:${job.status}:${job.revisionCount}:${job.draftId ?? ''}`;
}

/**
 * Pure, React 19 batching-safe transition detector comparing `prevMap` against `nextJobs`.
 * Runs outside `setState` updaters (inside `useEffect`) and deduplicates repeated polls via
 * `previouslyHandledKeys`.
 */
export function computeAiJobTransitions(
  prevMap: ReadonlyMap<string, AiJobPublicSummary>,
  nextJobs: ReadonlyMap<string, AiJobPublicSummary> | readonly AiJobPublicSummary[],
  previouslyHandledKeys: ReadonlySet<string>,
  initialDiscoveryJobIds?: ReadonlySet<string>,
): AiJobTransitionsResult {
  const nextList = nextJobs instanceof Map ? Array.from(nextJobs.values()) : nextJobs;
  const nextHandledKeys = new Set(previouslyHandledKeys);
  const settled: AiJobSettledTransition[] = [];
  const reopenedJobIds: string[] = [];

  for (const job of nextList) {
    if (!job?.jobId) continue;
    const prev = prevMap.get(job.jobId);
    const transitionKey = makeAiJobTransitionKey(job);

    if (previouslyHandledKeys.has(transitionKey)) {
      continue;
    }

    if (job.status === 'queued' || job.status === 'running') {
      nextHandledKeys.add(transitionKey);
      reopenedJobIds.push(job.jobId);
      continue;
    }

    if (SETTLED_STATUSES.has(job.status)) {
      nextHandledKeys.add(transitionKey);
      if (job.status === 'waiting_review') {
        reopenedJobIds.push(job.jobId);
      }
      const isInitialDiscovery = !prev && Boolean(initialDiscoveryJobIds?.has(job.jobId));
      settled.push({
        job,
        previousStatus: prev?.status ?? null,
        isInitialDiscovery,
        transitionKey,
      });
    }
  }

  return {
    settled,
    reopenedJobIds,
    nextHandledKeys,
  };
}

/**
 * Merges an incoming `AiJobPublicSummary` with an existing cached summary for the same `jobId`,
 * preserving `publicAccessToken` / `resultRef` when the incoming snapshot omits them while
 * letting authoritative server updates advance status, steps, revisionCount, and resultRef.
 */
export function mergeAiJobSummary(
  existing: AiJobPublicSummary | undefined,
  incoming: AiJobPublicSummary,
): AiJobPublicSummary {
  if (!existing) return incoming;
  // Polling, the enqueue response and a refresh after review can arrive out of order.
  const newer = Date.parse(incoming.updatedAt) > Date.parse(existing.updatedAt);
  const rolledBack = newer && existing.status === 'running' && incoming.status === 'waiting_review' &&
    incoming.revisionCount === existing.revisionCount - 1;
  if (!rolledBack && isStaleAiJobUpdate(existing, incoming.status, incoming.revisionCount, incoming.currentStep)) {
    return existing;
  }
  return {
    ...existing,
    ...incoming,
    publicAccessToken: incoming.publicAccessToken ?? existing.publicAccessToken,
    triggerApiUrl: incoming.triggerApiUrl ?? existing.triggerApiUrl,
    runId: incoming.runId ?? existing.runId,
    draftId: incoming.draftId ?? existing.draftId,
    resultRef: incoming.resultRef ?? existing.resultRef,
  };
}

/**
 * Deduplicates an array of AI job summaries by `jobId`, sorting newest-first by `createdAt`.
 */
export function deduplicateAiJobs(
  jobs: readonly AiJobPublicSummary[],
): AiJobPublicSummary[] {
  const map = new Map<string, AiJobPublicSummary>();
  for (const job of jobs) {
    if (!job?.jobId) continue;
    map.set(job.jobId, mergeAiJobSummary(map.get(job.jobId), job));
  }
  return Array.from(map.values()).sort((a, b) => {
    const aTime = Date.parse(a.createdAt) || 0;
    const bTime = Date.parse(b.createdAt) || 0;
    return bTime - aTime;
  });
}

export function useActiveBoardAiJobs(options: UseActiveBoardAiJobsOptions) {
  const {
    apiEndpoint,
    getToken,
    fetchImpl,
    boardId,
    boardOwnerId,
    shareToken,
    callerOrgId,
    isSignedIn,
    canCancel = true,
    onJobSettled,
  } = options;

  const [jobsMap, setJobsMap] = useState<Map<string, AiJobPublicSummary>>(() => new Map());
  const [liveOverlays, setLiveOverlays] = useState<Record<string, AiJobLiveOverlay>>({});
  const [dismissedJobIds, setDismissedJobIds] = useState<ReadonlySet<string>>(() => new Set());
  const [cancelingJobIds, setCancelingJobIds] = useState<ReadonlySet<string>>(() => new Set());

  const jobsMapRef = useRef(jobsMap);
  jobsMapRef.current = jobsMap;

  const prevJobsRef = useRef<Map<string, AiJobPublicSummary>>(new Map());
  const handledTransitionKeysRef = useRef<Set<string>>(new Set());
  const initialDiscoveryJobIdsRef = useRef<Set<string>>(new Set());
  const retryHandlersRef = useRef<Map<string, () => void>>(new Map());
  const extraSettledListenersRef = useRef<Set<AiJobSettledListener>>(new Set());

  const onJobSettledRef = useRef(onJobSettled);
  onJobSettledRef.current = onJobSettled;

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
    boardOwnerId,
    shareToken,
    callerOrgId,
  };

  // Pure state update: NEVER mutate side-effect queues inside a React 19 batched setState updater!
  const upsertJobs = useCallback(
    (incomingList: readonly AiJobPublicSummary[], isInitialDiscovery: boolean) => {
      if (incomingList.length === 0) return;

      for (const incoming of incomingList) {
        if (!incoming?.jobId) continue;
        if (isInitialDiscovery) {
          if (!prevJobsRef.current.has(incoming.jobId) && !jobsMapRef.current.has(incoming.jobId)) {
            initialDiscoveryJobIdsRef.current.add(incoming.jobId);
          }
        } else {
          initialDiscoveryJobIdsRef.current.delete(incoming.jobId);
        }
      }

      setJobsMap((prev) => {
        const next = new Map(prev);
        for (const incoming of incomingList) {
          if (!incoming?.jobId) continue;
          const previous = next.get(incoming.jobId);
          const merged = mergeAiJobSummary(previous, incoming);
          next.set(merged.jobId, merged);
        }
        return next;
      });
    },
    [],
  );

  // Detect status/revision transitions AFTER React commits `jobsMap` (safe under React 19 automatic batching).
  useEffect(() => {
    const { settled, reopenedJobIds, nextHandledKeys } = computeAiJobTransitions(
      prevJobsRef.current,
      jobsMap,
      handledTransitionKeysRef.current,
      initialDiscoveryJobIdsRef.current,
    );
    handledTransitionKeysRef.current = nextHandledKeys;
    prevJobsRef.current = new Map(jobsMap);

    for (const jobId of jobsMap.keys()) {
      initialDiscoveryJobIdsRef.current.delete(jobId);
    }

    if (reopenedJobIds.length > 0) {
      setDismissedJobIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of reopenedJobIds) {
          if (next.delete(id)) changed = true;
        }
        return changed ? next : prev;
      });
    }

    for (const item of settled) {
      if (item.job.status === 'completed') {
        deleteAiJobRetryDescriptor(item.job.jobId);
      }
      const meta: AiJobSettledMeta = {
        isInitialDiscovery: item.isInitialDiscovery,
        previousStatus: item.previousStatus,
      };
      onJobSettledRef.current?.(item.job, meta);
      for (const listener of extraSettledListenersRef.current) {
        try {
          listener(item.job, meta);
        } catch {
          // Isolate listener errors so other listeners still run.
        }
      }
    }
  }, [jobsMap]);

  const enqueueTrackedJob = useCallback(
    (job: AiJobPublicSummary, enqueueOptions?: EnqueueAiJobOptions) => {
      if (enqueueOptions?.onRetry) {
        retryHandlersRef.current.set(job.jobId, enqueueOptions.onRetry);
      }
      if (enqueueOptions?.retryDescriptor) {
        saveAiJobRetryDescriptor(job.jobId, enqueueOptions.retryDescriptor);
      }
      // Explicitly re-show if the job was previously dismissed (e.g. Waitpoint resume after reject).
      setDismissedJobIds((prev) => {
        if (!prev.has(job.jobId)) return prev;
        const next = new Set(prev);
        next.delete(job.jobId);
        return next;
      });
      upsertJobs([job], false);
    },
    [upsertJobs],
  );

  const updateTrackedJob = useCallback(
    (job: AiJobPublicSummary) => {
      upsertJobs([job], false);
    },
    [upsertJobs],
  );

  const updateLiveOverlay = useCallback((jobId: string, overlay: AiJobLiveOverlay) => {
    setLiveOverlays((prev) => {
      const existing = prev[jobId];
      if (
        existing &&
        existing.streamPreviewText === overlay.streamPreviewText &&
        existing.realtimeError === overlay.realtimeError &&
        existing.progress?.status === overlay.progress?.status &&
        existing.progress?.step === overlay.progress?.step &&
        existing.progress?.stepCode === overlay.progress?.stepCode &&
        existing.progress?.stepMessage === overlay.progress?.stepMessage &&
        existing.progress?.revisionRound === overlay.progress?.revisionRound &&
        existing.progress?.draftId === overlay.progress?.draftId &&
        existing.progress?.committedMode === overlay.progress?.committedMode
      ) {
        return prev;
      }
      return {
        ...prev,
        [jobId]: overlay,
      };
    });
  }, []);

  const dismissTrackedJob = useCallback((jobId: string) => {
    setDismissedJobIds((prev) => {
      if (prev.has(jobId)) return prev;
      const next = new Set(prev);
      next.add(jobId);
      return next;
    });
  }, []);

  const cancelTrackedJob = useCallback(
    async (jobId: string): Promise<AiJobPublicSummary | null> => {
      if (!apiEndpoint) return null;
      const existing = jobsMapRef.current.get(jobId);
      setCancelingJobIds((prev) => {
        const next = new Set(prev);
        next.add(jobId);
        return next;
      });
      try {
        const res = await cancelAiJob(jobId, {
          ...scopeRef.current,
          boardOwnerId: existing?.boardOwnerId ?? scopeRef.current.boardOwnerId,
        });
        if (res.job) {
          upsertJobs([res.job], false);
          return res.job;
        }
        return null;
      } finally {
        setCancelingJobIds((prev) => {
          if (!prev.has(jobId)) return prev;
          const next = new Set(prev);
          next.delete(jobId);
          return next;
        });
      }
    },
    [apiEndpoint, upsertJobs],
  );

  const getTrackedJob = useCallback((jobId: string): AiJobPublicSummary | undefined => {
    return jobsMapRef.current.get(jobId);
  }, []);

  const invokeRetryForJob = useCallback(
    (jobId: string): boolean => {
      const retryFn = retryHandlersRef.current.get(jobId);
      if (!retryFn) return false;
      dismissTrackedJob(jobId);
      retryFn();
      return true;
    },
    [dismissTrackedJob],
  );

  const subscribeJobSettled = useCallback((listener: AiJobSettledListener) => {
    extraSettledListenersRef.current.add(listener);
    return () => {
      extraSettledListenersRef.current.delete(listener);
    };
  }, []);

  const hasInitialFetchedRef = useRef<string>('');
  const inFlightScopeRef = useRef<string | null>(null);
  const refreshSeqRef = useRef(0);

  const refreshActiveJobs = useCallback(async () => {
    // Skip silently in unauthenticated local-only mode so offline/anonymous mode has zero network noise.
    if (!apiEndpoint) return;
    if (!isSignedIn && !shareToken) return;

    const scopeKey = `${boardId ?? '__global__'}:${boardOwnerId ?? ''}:${shareToken ?? ''}`;
    // Only coalesce duplicate refreshes for the EXACT same scope; never drop a newly activated boardId scope!
    if (inFlightScopeRef.current === scopeKey) return;

    inFlightScopeRef.current = scopeKey;
    const seq = ++refreshSeqRef.current;
    const isInitialForScope = hasInitialFetchedRef.current !== scopeKey;

    try {
      const collected: AiJobPublicSummary[] = [];

      if (boardId) {
        try {
          const boardRes = await listBoardActiveAiJobs(boardId, {
            ...scopeRef.current,
            status: 'active',
          });
          if (Array.isArray(boardRes.jobs)) {
            collected.push(...boardRes.jobs);
          }
        } catch {
          // Non-fatal: board may be unsaved/local-only.
        }
      }

      if (isSignedIn) {
        try {
          const ownerRes = await listOwnerActiveAiJobs({
            ...scopeRef.current,
            status: 'active',
          });
          if (Array.isArray(ownerRes.jobs)) {
            for (const job of ownerRes.jobs) {
              // On a board route, include owner jobs that are global (no boardId) or target this board.
              // On Home/Assets (no boardId), include all owner active jobs.
              if (!boardId || !job.boardId || job.boardId === boardId) {
                collected.push(job);
              }
            }
          }
        } catch {
          // Non-fatal network error.
        }
      }

      // Ignore stale responses if a newer scope refresh superseded this call.
      if (refreshSeqRef.current !== seq) return;

      hasInitialFetchedRef.current = scopeKey;
      if (collected.length > 0) {
        upsertJobs(deduplicateAiJobs(collected), isInitialForScope);
      }
    } finally {
      if (inFlightScopeRef.current === scopeKey) {
        inFlightScopeRef.current = null;
      }
    }
  }, [apiEndpoint, boardId, boardOwnerId, isSignedIn, shareToken, upsertJobs]);

  // Clear jobs belonging to a different board when switching boards; keep global (boardId == null) jobs.
  useEffect(() => {
    if (!boardId) return;
    setJobsMap((prev) => {
      let changed = false;
      const next = new Map<string, AiJobPublicSummary>();
      for (const [id, job] of prev) {
        if (!job.boardId || job.boardId === boardId) {
          next.set(id, job);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [boardId]);

  // Auto-discover on mount, boardId switch, browser online, and document visibilityState === 'visible'
  useEffect(() => {
    if (!apiEndpoint || (!isSignedIn && !shareToken)) {
      if (!isSignedIn && !shareToken) {
        prevJobsRef.current = new Map();
        handledTransitionKeysRef.current = new Set();
        initialDiscoveryJobIdsRef.current = new Set();
        setJobsMap(new Map());
      }
      return;
    }

    void refreshActiveJobs();

    const handleOnline = () => {
      void refreshActiveJobs();
    };
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void refreshActiveJobs();
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [apiEndpoint, boardId, boardOwnerId, isSignedIn, refreshActiveJobs, shareToken]);

  const allJobs = useMemo(
    () => deduplicateAiJobs(Array.from(jobsMap.values())),
    [jobsMap],
  );

  const visibleJobs = useMemo(
    () => allJobs.filter((job) => !dismissedJobIds.has(job.jobId)),
    [allJobs, dismissedJobIds],
  );

  const activeStreamingJobs = useMemo(
    () => visibleJobs.filter((job) => !isTerminalAiJobStatus(job.status)),
    [visibleJobs],
  );

  const capsuleJobs = useMemo<CapsuleJobItem[]>(() => {
    return visibleJobs.map((job) => {
      const overlay = liveOverlays[job.jobId];
      return mapAiJobToCapsuleItem(job, {
        progress: overlay?.progress ?? null,
        streamPreviewText: overlay?.streamPreviewText ?? '',
        canCancel,
      });
    });
  }, [canCancel, liveOverlays, visibleJobs]);

  return {
    jobs: visibleJobs,
    allJobs,
    activeStreamingJobs,
    capsuleJobs,
    cancelingJobIds,
    enqueueTrackedJob,
    updateTrackedJob,
    updateLiveOverlay,
    cancelTrackedJob,
    dismissTrackedJob,
    refreshActiveJobs,
    getTrackedJob,
    invokeRetryForJob,
    subscribeJobSettled,
  };
}
