export * from '../../shared/collaboration';
export type {
  ArticleDraftDiffEntry,
  BoardDraftDetail,
  BoardDraftSummary,
  DraftActorType,
  DraftChangeSummary,
  DraftConflictResolution,
  DraftEventAction,
  DraftEventControlEvent,
  DraftLayoutIssue,
  DraftLayoutReport,
  DraftThreeWayDiffResult,
  ShapeDiffItem,
  ShapeDiffKind,
} from './drafts';

import type {
  CollabControlEvent,
  CollaboratorViewport,
  RoomStateControlEvent,
  SessionReadyControlEvent,
} from '../../shared/collaboration';
import type { DraftEventControlEvent } from './drafts';

// Backwards-compatible aliases pointing directly to canonical shared types.
export type FrontendCollaboratorViewport = CollaboratorViewport;
export type ExtendedSessionReadyControlEvent = SessionReadyControlEvent;
export type ExtendedRoomStateControlEvent = RoomStateControlEvent;
export type ExtendedCollabControlEvent = CollabControlEvent | DraftEventControlEvent;
