export {
  BoardCollaborationStore,
  type BoardCollaborationStoreOptions,
  type BoardStoreState,
  type BoardSyncProvider,
  type CommitShapePatchesOptions,
  type LocalEphemeralState,
  type MutationOptions,
  type ShapePatchEntry,
} from './BoardCollaborationStore';

export {
  applyEphemeralTransformsToShapes,
  areShapeFieldValuesEqual,
  cloneShape,
  cloneShapeFieldValue,
  compareIndexedShapes,
  compareSortKeys,
  computeMinimalSortKeyAssignments,
  DRAFT_MERGE_ORIGIN,
  exportSnapshotFromYDoc,
  generateSortKeysBetween,
  getMetaYMap,
  getShapesYMap,
  HYDRATE_ORIGIN,
  hydrateYDocFromSnapshot,
  isValidSortKey,
  LOCAL_ORIGIN,
  META_MAP_KEY,
  patchShapeYMap,
  readIndexedShapesFromYDoc,
  readMetaFromYDoc,
  readShapesFromYDoc,
  REMOTE_ORIGIN,
  SHAPES_MAP_KEY,
  shapeToYMap,
  SORT_KEY_FIELD,
  SYSTEM_ASYNC_ORIGIN,
  SYSTEM_MIGRATION_ORIGIN,
  writeMetaToYDoc,
  writeShapeToYMap,
  yMapToIndexedShape,
  type BoardMeta,
  type BoardTransactionOrigin,
  type IndexedBoardShape,
  type ShapeCodecOptions,
} from './boardYjsCodec';

export {
  useBoardCollaborationStore,
  type UseBoardCollaborationStoreOptions,
} from './useBoardCollaborationStore';

export {
  flushBoard,
  listSharedWithMeBoards,
  type FlushBoardResponse,
  type SharedWithMeBoard,
} from './collaborationApi';

export {
  BunWebSocketProvider,
  buildCollabWebSocketUrl,
  type AccessRevokedNotice,
  type ArticleCollaborationHandle,
  type BunWebSocketProviderOptions,
  type CollabRoomRuntimeState,
  type PermissionDowngradedNotice,
} from './BunWebSocketProvider';
