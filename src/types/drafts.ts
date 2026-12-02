export type DraftStatus =
  | 'editing'
  | 'ready_for_review'
  | 'merged'
  | 'changes_requested'
  | 'discarded';

export type DraftActorType = 'human' | 'ai_builtin' | 'mcp_agent';

export type DraftConflictResolution = 'keep_main' | 'accept_draft';

export type ArticleDraftDiffEntry = {
  articleId: string;
  title: string;
  baseTitle?: string;
  baseMarkdown: string;
  draftMarkdown: string;
  baseContentJson?: unknown;
  draftContentJson?: unknown;
};

export type DraftChangeSummary = {
  added: number;
  modified: number;
  deleted: number;
  articlesChanged?: number;
};

export type ShapeDiffKind = 'added' | 'modified' | 'deleted' | 'conflict';

export type ShapeDiffItem = {
  shapeId: string;
  kind: ShapeDiffKind;
  baseShape: Record<string, unknown> | null;
  draftShape: Record<string, unknown> | null;
  mainShape: Record<string, unknown> | null;
  changedFields: string[];
  conflictingFields: string[];
};

export type DraftThreeWayDiffResult = {
  currentMainRevision: number;
  items: ShapeDiffItem[];
  summary: {
    added: number;
    modified: number;
    deleted: number;
    conflicts: number;
  };
};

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

export type BoardDraftSummary = {
  draftId: string;
  boardOwnerId: string;
  boardId: string;
  baseRevision: number;
  title: string;
  summary: string;
  status: DraftStatus;
  actorType: DraftActorType;
  actorUserId: string;
  actorName: string;
  layoutReport?: DraftLayoutReport | unknown | null;
  reviewNote?: string | null;
  mergedVersionId?: string | null;
  changeSummary: DraftChangeSummary;
  createdAt: string;
  updatedAt: string;
};

export type BoardDraftDetail = BoardDraftSummary & {
  baseSnapshot: { shapes: unknown[]; title?: string };
  draftSnapshot: { shapes: unknown[]; title?: string };
  articleDiffs?: ArticleDraftDiffEntry[] | null;
  diffPlan?: DraftThreeWayDiffResult;
};

export type DraftEventAction =
  | 'created'
  | 'updated'
  | 'ready_for_review'
  | 'merged'
  | 'changes_requested'
  | 'discarded';

export type DraftEventControlEvent = {
  type: 'draft_event';
  action: DraftEventAction;
  boardId: string;
  boardOwnerId: string;
  draft: BoardDraftSummary;
  activeDraftCount: number;
  revision?: number;
};
