// Canonical Phase 2 Draft & Visual Diff contracts are owned by `shared/collaboration.ts`.
// Re-export them here so frontend imports share a single source of truth with the backend.
export {
  ACTIVE_DRAFT_STATUSES,
  DRAFT_STATUSES,
  FREE_ACTIVE_DRAFT_LIMIT,
  isActiveDraftStatus,
  isDraftStatus,
  type ActiveDraftStatus,
  type ArticleDraftDiffEntry,
  type BoardDraftDetail,
  type BoardDraftSummary,
  type DraftActorType,
  type DraftChangeSummary,
  type DraftConflictResolution,
  type DraftControlEvent,
  type DraftEventAction,
  type DraftEventControlEvent,
  type DraftStatus,
  type DraftThreeWayDiffResult,
  type ShapeDiffItem,
  type ShapeDiffKind,
} from '../../shared/collaboration';

export type DraftLayoutIssue = {
  code?: string;
  severity?: 'error' | 'warning' | 'info' | string;
  shapeId?: string;
  message?: string;
};

export type DraftLayoutReport = {
  ok?: boolean;
  passed?: boolean;
  issueCount?: number;
  issues?: DraftLayoutIssue[];
  checkedAt?: string;
};
