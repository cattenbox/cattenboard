export * from '../../shared/collaboration';

import type {
  CollabControlEvent as SharedCollabControlEvent,
  CollaboratorViewport as SharedCollaboratorViewport,
  RoomStateControlEvent as SharedRoomStateControlEvent,
  SessionReadyControlEvent as SharedSessionReadyControlEvent,
} from '../../shared/collaboration';

export type FrontendCollaboratorViewport = SharedCollaboratorViewport & {
  centerX?: number;
  centerY?: number;
};

export type BoardSavedControlEvent = {
  type: 'board_saved';
  boardId?: string;
  revision: number;
  updatedAt?: string;
};

export type ExtendedSessionReadyControlEvent = SharedSessionReadyControlEvent & {
  revision?: number;
};

export type ExtendedRoomStateControlEvent = SharedRoomStateControlEvent & {
  revision?: number;
};

export type ExtendedCollabControlEvent =
  | SharedCollabControlEvent
  | BoardSavedControlEvent
  | ExtendedSessionReadyControlEvent
  | ExtendedRoomStateControlEvent;
