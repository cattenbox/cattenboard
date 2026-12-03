export * from '../../shared/collaboration';
export type { DraftLayoutIssue, DraftLayoutReport } from './drafts';

import type {
  CollabControlEvent,
  CollaboratorViewport,
  RoomStateControlEvent,
  SessionReadyControlEvent,
} from '../../shared/collaboration';

// Backwards-compatible aliases pointing directly to canonical shared types.
export type FrontendCollaboratorViewport = CollaboratorViewport;
export type ExtendedSessionReadyControlEvent = SessionReadyControlEvent;
export type ExtendedRoomStateControlEvent = RoomStateControlEvent;
export type ExtendedCollabControlEvent = CollabControlEvent;
