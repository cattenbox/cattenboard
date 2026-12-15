import { repairStudioDeletion } from '../board/studio/repair';
import { syncLinkedText } from '../board/studio/links';
import * as awarenessProtocol from 'y-protocols/awareness';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import type { BoardShape, BoardSnapshot, Language, Point } from '@/types';
import type {
  BoardRole,
  CollaboratorPresence,
  EffectiveMode,
  EphemeralShapeTransform,
} from '@/types/collaboration';
import { expandIdsWithFrameChildren } from '@/features/board/frames';
import { reorderShapes as reorderShapeList, type ZOrderMove } from '@/features/board/zOrder';
import {
  applyEphemeralTransformsToShapes,
  areShapeFieldValuesEqual,
  computeMinimalSortKeyAssignments,
  exportSnapshotFromYDoc,
  generateSortKeysBetween,
  getMetaYMap,
  getShapesYMap,
  HYDRATE_ORIGIN,
  hydrateYDocFromSnapshot,
  LOCAL_ORIGIN,
  patchShapeYMap,
  readIndexedShapesFromYDoc,
  readMetaFromYDoc,
  REMOTE_ORIGIN,
  shapeToYMap,
  SORT_KEY_FIELD,
  SYSTEM_ASYNC_ORIGIN,
  SYSTEM_MIGRATION_ORIGIN,
  writeMetaToYDoc,
  writeShapeToYMap,
  type BoardMeta,
  type BoardTransactionOrigin,
  type ShapeCodecOptions,
} from './boardYjsCodec';

export type ShapePatchEntry = {
  id: string;
  patch: Partial<BoardShape>;
};

export type CommitShapePatchesOptions = MutationOptions & {
  additions?: readonly BoardShape[];
  deleteIds?: readonly string[];
};

export type LocalEphemeralState = {
  dragging: Record<string, EphemeralShapeTransform> | null;
  drawingStroke: CollaboratorPresence['drawingStroke'];
};

export interface BoardSyncProvider {
  connect?(): void;
  disconnect?(): void;
  destroy?(): void;
}

export type BoardStoreState = {
  /** Canonical Y.Doc shapes (NEVER mutated by remoteDrags or ephemeral local drag preview). */
  shapes: BoardShape[];
  /** Display shapes for canvas rendering: canonical shapes + local drag preview + non-conflicting remote drags. */
  renderedShapes: BoardShape[];
  committedShapes: BoardShape[];
  meta: BoardMeta;
  canUndo: boolean;
  canRedo: boolean;
  readOnly: boolean;
  role: BoardRole;
  effectiveMode: EffectiveMode;
  hasUnsyncedLocalChanges: boolean;
  remoteSyncActive: boolean;
  remotePresences: CollaboratorPresence[];
};

export type BoardCollaborationStoreOptions = {
  doc?: Y.Doc;
  awareness?: awarenessProtocol.Awareness;
  initialShapes?: BoardShape[];
  initialMeta?: Partial<BoardMeta>;
  initialSnapshot?: BoardSnapshot;
  role?: BoardRole;
  effectiveMode?: EffectiveMode;
  readOnly?: boolean;
  /** Y.UndoManager captureTimeout in ms (default: 400). */
  captureTimeout?: number;
  /** Throttle interval for local ephemeral drag/stroke Awareness emission in ms (default: 40). */
  awarenessThrottleMs?: number;
  codecOptions?: ShapeCodecOptions;
};

export type MutationOptions = {
  origin?: BoardTransactionOrigin;
  /**
   * When true, keeps the UndoManager capture window open so rapid edits (e.g. typing)
   * within `captureTimeout` coalesce into a single undo step. Defaults to false for
   * discrete gestures/commits.
   */
  coalesce?: boolean;
};

const DEFAULT_CAPTURE_TIMEOUT_MS = 400;
const DEFAULT_AWARENESS_THROTTLE_MS = 40;

function extractLocalEphemeralStateFromPatches(
  committedShapes: readonly BoardShape[],
  previewPatches: ReadonlyMap<string, Partial<BoardShape>>,
  previewAdditions: readonly BoardShape[],
): LocalEphemeralState {
  const committedById = new Map<string, BoardShape>();
  for (const shape of committedShapes) {
    committedById.set(shape.id, shape);
  }

  let dragging: Record<string, EphemeralShapeTransform> | null = null;
  let drawingStroke: CollaboratorPresence['drawingStroke'] = null;

  for (const shape of previewAdditions) {
    if (shape.type === 'pen' && shape.points.length >= 2) {
      drawingStroke = {
        points: shape.points.slice(),
        stroke: shape.stroke,
        strokeWidth: shape.strokeWidth,
        ...(shape.opacity !== undefined ? { opacity: shape.opacity } : {}),
      };
    }
  }

  for (const [id, patch] of previewPatches) {
    const base = committedById.get(id);
    if (!base) continue;
    const merged = { ...base, ...patch } as BoardShape;

    if ('x' in merged && 'y' in merged && 'x' in base && 'y' in base) {
      const moved = merged.x !== base.x || merged.y !== base.y;
      const resized =
        'width' in merged &&
        'height' in merged &&
        'width' in base &&
        'height' in base &&
        (merged.width !== base.width || merged.height !== base.height);
      const rotated = (merged.rotation ?? 0) !== (base.rotation ?? 0);

      if (moved || resized || rotated) {
        if (!dragging) dragging = {};
        const transform: EphemeralShapeTransform = {
          x: merged.x,
          y: merged.y,
        };
        if ('width' in merged && 'height' in merged) {
          transform.width = merged.width;
          transform.height = merged.height;
        }
        if (merged.rotation !== undefined) {
          transform.rotation = merged.rotation;
        }
        dragging[id] = transform;
      }
    }
  }

  return { dragging, drawingStroke };
}

function diffShapesToPreviewPatches(
  committedShapes: readonly BoardShape[],
  nextShapes: readonly BoardShape[],
): { patches: Map<string, Partial<BoardShape>>; additions: BoardShape[] } {
  const committedById = new Map<string, BoardShape>();
  for (const shape of committedShapes) {
    committedById.set(shape.id, shape);
  }

  const patches = new Map<string, Partial<BoardShape>>();
  const additions: BoardShape[] = [];

  for (const shape of nextShapes) {
    const base = committedById.get(shape.id);
    if (!base) {
      additions.push(shape);
      continue;
    }

    const baseRecord = base as Record<string, unknown>;
    const nextRecord = shape as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    let changed = false;

    for (const [key, value] of Object.entries(nextRecord)) {
      if (key === 'id') continue;
      if (!areShapeFieldValuesEqual(baseRecord[key], value)) {
        patch[key] = value;
        changed = true;
      }
    }
    for (const key of Object.keys(baseRecord)) {
      if (key === 'id' || key in nextRecord) continue;
      if (baseRecord[key] !== undefined) {
        patch[key] = undefined;
        changed = true;
      }
    }

    if (changed) {
      patches.set(shape.id, patch as Partial<BoardShape>);
    }
  }

  return { patches, additions };
}

function areEphemeralStatesEqual(a: LocalEphemeralState, b: LocalEphemeralState): boolean {
  if (Boolean(a.dragging) !== Boolean(b.dragging)) return false;
  if (a.dragging && b.dragging) {
    const keysA = Object.keys(a.dragging);
    const keysB = Object.keys(b.dragging);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      const ta = a.dragging[key];
      const tb = b.dragging[key];
      if (!tb) return false;
      if (
        ta.x !== tb.x ||
        ta.y !== tb.y ||
        ta.width !== tb.width ||
        ta.height !== tb.height ||
        ta.rotation !== tb.rotation
      ) {
        return false;
      }
    }
  }

  if (Boolean(a.drawingStroke) !== Boolean(b.drawingStroke)) return false;
  if (a.drawingStroke && b.drawingStroke) {
    if (
      a.drawingStroke.stroke !== b.drawingStroke.stroke ||
      a.drawingStroke.strokeWidth !== b.drawingStroke.strokeWidth ||
      a.drawingStroke.opacity !== b.drawingStroke.opacity ||
      a.drawingStroke.points.length !== b.drawingStroke.points.length
    ) {
      return false;
    }
    for (let i = 0; i < a.drawingStroke.points.length; i += 1) {
      if (a.drawingStroke.points[i] !== b.drawingStroke.points[i]) return false;
    }
  }

  return true;
}

function isCollaboratorPresence(value: unknown): value is CollaboratorPresence {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.userId === 'string' && typeof candidate.displayName === 'string';
}

export class BoardCollaborationStore {
  private _doc: Y.Doc;
  private _yShapes: Y.Map<Y.Map<unknown>>;
  private _yMeta: Y.Map<unknown>;
  private _awareness: awarenessProtocol.Awareness;
  private _undoManager: Y.UndoManager;

  get doc(): Y.Doc {
    return this._doc;
  }

  get yShapes(): Y.Map<Y.Map<unknown>> {
    return this._yShapes;
  }

  get yMeta(): Y.Map<unknown> {
    return this._yMeta;
  }

  get awareness(): awarenessProtocol.Awareness {
    return this._awareness;
  }

  get undoManager(): Y.UndoManager {
    return this._undoManager;
  }

  private readonly codecOptions: ShapeCodecOptions;
  private readonly captureTimeout: number;
  private readonly awarenessThrottleMs: number;
  private ownsDoc: boolean;
  private ownsAwareness: boolean;

  private readonly stateListeners = new Set<() => void>();
  private readonly localUpdateListeners = new Set<(update: Uint8Array, origin: unknown) => void>();
  private readonly localEphemeralListeners = new Set<(ephemeral: LocalEphemeralState) => void>();

  private role: BoardRole;
  private effectiveMode: EffectiveMode;
  private readOnly: boolean;

  private committedShapes: BoardShape[] = [];
  private localPreviewPatches = new Map<string, Partial<BoardShape>>();
  private localPreviewAdditions: BoardShape[] = [];
  private meta: BoardMeta;
  private remotePresences: CollaboratorPresence[] = [];
  private remoteDrags: Record<string, EphemeralShapeTransform> = {};

  private provider: BoardSyncProvider | null = null;
  private indexedDbPersistence: IndexeddbPersistence | null = null;
  private lastSyncedStateVector: Uint8Array;
  private unsyncedLocalChanges = false;

  private lastPublishedEphemeral: LocalEphemeralState = { dragging: null, drawingStroke: null };
  private pendingEphemeral: LocalEphemeralState | null = null;
  private lastEphemeralEmitAt = 0;
  private ephemeralTimer: ReturnType<typeof setTimeout> | null = null;

  private txDepth = 0;
  private destroyed = false;
  private stateSnapshot: BoardStoreState;

  constructor(options: BoardCollaborationStoreOptions = {}) {
    this.ownsDoc = !options.doc;
    this._doc = options.doc ?? new Y.Doc();
    this._yShapes = getShapesYMap(this._doc);
    this._yMeta = getMetaYMap(this._doc);

    this.ownsAwareness = !options.awareness;
    this._awareness = options.awareness ?? new awarenessProtocol.Awareness(this._doc);

    this.codecOptions = options.codecOptions ?? {};
    this.captureTimeout = options.captureTimeout ?? DEFAULT_CAPTURE_TIMEOUT_MS;
    this.awarenessThrottleMs = Math.max(0, options.awarenessThrottleMs ?? DEFAULT_AWARENESS_THROTTLE_MS);

    this.role = options.role ?? 'owner';
    this.effectiveMode = options.effectiveMode ?? (options.readOnly ? 'view' : 'edit');
    this.readOnly = options.readOnly ?? this.effectiveMode !== 'edit';

    this._undoManager = new Y.UndoManager([this._yShapes, this._yMeta], {
      trackedOrigins: new Set<unknown>([LOCAL_ORIGIN]),
      captureTimeout: this.captureTimeout,
    });

    // Hydrate initial state before attaching listeners so initial setup is never treated as a local edit.
    if (options.initialSnapshot) {
      hydrateYDocFromSnapshot(this.doc, options.initialSnapshot, {
        ...this.codecOptions,
        origin: HYDRATE_ORIGIN,
      });
    } else if (options.initialShapes || options.initialMeta) {
      this.doc.transact(() => {
        if (options.initialShapes && options.initialShapes.length > 0) {
          this.writeFullShapeListInTx(options.initialShapes);
        }
        if (options.initialMeta) {
          writeMetaToYDoc(this.doc, {
            version: 1,
            boardId: options.initialMeta.boardId ?? 'default',
            name: options.initialMeta.name ?? '',
            language: options.initialMeta.language ?? 'en',
            ...options.initialMeta,
          });
        }
      }, HYDRATE_ORIGIN);
    }

    this.undoManager.clear();
    this.lastSyncedStateVector = Y.encodeStateVector(this.doc);
    this.committedShapes = readIndexedShapesFromYDoc(this.doc).map((entry) => entry.shape);
    this.meta = readMetaFromYDoc(this.doc);
    this.stateSnapshot = this.buildStateSnapshot();

    this.doc.on('update', this.handleDocUpdate);
    this.doc.on('afterTransaction', this.handleAfterTransaction);
    this.undoManager.on('stack-item-added', this.handleUndoStackChange);
    this.undoManager.on('stack-item-popped', this.handleUndoStackChange);
    this.undoManager.on('stack-cleared', this.handleUndoStackChange);
    this.awareness.on('change', this.handleAwarenessChange);
  }

  // ── Subscription & State Access (React useSyncExternalStore compatible) ──

  getState = (): BoardStoreState => {
    return this.stateSnapshot;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  };

  getShapes = (): BoardShape[] => {
    return this.committedShapes;
  };

  getCanonicalShapes = (): BoardShape[] => {
    return this.committedShapes;
  };

  getRenderedShapes = (): BoardShape[] => {
    return this.stateSnapshot.renderedShapes;
  };

  getCommittedShapes = (): BoardShape[] => {
    return this.committedShapes;
  };

  getShapeById(id: string): BoardShape | undefined {
    return this.committedShapes.find((shape) => shape.id === id);
  }

  getRenderedShapeById(id: string): BoardShape | undefined {
    return this.stateSnapshot.renderedShapes.find((shape) => shape.id === id);
  }

  getMeta(): BoardMeta {
    return this.meta;
  }

  canUndo(): boolean {
    return !this.readOnly && this.undoManager.undoStack.length > 0;
  }

  canRedo(): boolean {
    return !this.readOnly && this.undoManager.redoStack.length > 0;
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  getRole(): BoardRole {
    return this.role;
  }

  getEffectiveMode(): EffectiveMode {
    return this.effectiveMode;
  }

  isRemoteSyncActive(): boolean {
    return this.provider !== null;
  }

  // ── Permissions & Read-Only Guard ──

  setReadOnly(readOnly: boolean): void {
    const nextEffectiveMode: EffectiveMode = readOnly
      ? this.effectiveMode === 'edit'
        ? 'view'
        : this.effectiveMode
      : 'edit';
    this.setPermissionState({ readOnly, effectiveMode: nextEffectiveMode });
  }

  setPermissionState(params: {
    role?: BoardRole;
    effectiveMode?: EffectiveMode;
    readOnly?: boolean;
  }): void {
    const nextRole = params.role ?? this.role;
    const nextMode =
      params.effectiveMode ??
      (params.readOnly !== undefined
        ? params.readOnly
          ? this.effectiveMode === 'edit'
            ? 'view'
            : this.effectiveMode
          : 'edit'
        : this.effectiveMode);
    const nextReadOnly = params.readOnly ?? nextMode !== 'edit';

    if (
      nextRole === this.role &&
      nextMode === this.effectiveMode &&
      nextReadOnly === this.readOnly
    ) {
      return;
    }

    this.role = nextRole;
    this.effectiveMode = nextMode;
    this.readOnly = nextReadOnly;

    if (this.readOnly && this.hasLocalPreview()) {
      this.clearLocalPreview(false);
    }

    this.refreshStateAndNotify();
  }

  // ── High-Frequency Ephemeral Preview (60fps local + 30-50ms throttled Awareness) ──

  private hasLocalPreview(): boolean {
    return this.localPreviewPatches.size > 0 || this.localPreviewAdditions.length > 0;
  }

  previewShapePatches(
    patches: ReadonlyArray<ShapePatchEntry>,
    additions: readonly BoardShape[] = [],
  ): boolean {
    if (this.destroyed || this.readOnly) return false;
    const nextPatches = new Map<string, Partial<BoardShape>>();
    for (const { id, patch } of patches) {
      const existing = nextPatches.get(id);
      nextPatches.set(id, existing ? ({ ...existing, ...patch } as Partial<BoardShape>) : { ...patch });
    }
    this.localPreviewPatches = nextPatches;
    this.localPreviewAdditions = additions.slice();
    const ephemeral = extractLocalEphemeralStateFromPatches(
      this.committedShapes,
      this.localPreviewPatches,
      this.localPreviewAdditions,
    );
    this.scheduleEphemeralBroadcast(ephemeral);
    this.refreshStateAndNotify();
    return true;
  }

  previewShapes(nextShapes: BoardShape[]): boolean {
    if (this.destroyed || this.readOnly) return false;
    const { patches, additions } = diffShapesToPreviewPatches(this.committedShapes, nextShapes);
    this.localPreviewPatches = patches;
    this.localPreviewAdditions = additions;
    const ephemeral = extractLocalEphemeralStateFromPatches(
      this.committedShapes,
      this.localPreviewPatches,
      this.localPreviewAdditions,
    );
    this.scheduleEphemeralBroadcast(ephemeral);
    this.refreshStateAndNotify();
    return true;
  }

  clearLocalPreview(notify = true): void {
    const hadPreview = this.hasLocalPreview();
    this.localPreviewPatches.clear();
    this.localPreviewAdditions = [];
    this.cancelEphemeralTimer();
    this.flushEphemeralImmediate({ dragging: null, drawingStroke: null });
    if (hadPreview && notify) {
      this.refreshStateAndNotify();
    }
  }

  onLocalEphemeralChange(listener: (ephemeral: LocalEphemeralState) => void): () => void {
    this.localEphemeralListeners.add(listener);
    return () => {
      this.localEphemeralListeners.delete(listener);
    };
  }

  updateLocalPresence(patch: Partial<CollaboratorPresence>): void {
    if (this.destroyed) return;
    const current = (this.awareness.getLocalState() ?? {}) as Record<string, unknown>;
    this.awareness.setLocalState({
      ...current,
      ...patch,
      lastActiveAt: Date.now(),
    });
  }

  getRemotePresences(): CollaboratorPresence[] {
    return this.remotePresences;
  }

  encodeAwarenessUpdate(clients: number[] = [this.doc.clientID]): Uint8Array {
    return awarenessProtocol.encodeAwarenessUpdate(this.awareness, clients);
  }

  applyRemoteAwarenessUpdate(update: Uint8Array): void {
    if (this.destroyed) return;
    awarenessProtocol.applyAwarenessUpdate(this.awareness, update, REMOTE_ORIGIN);
  }

  // ── Core Transactional Mutations (Single-Transaction Atomicity) ──

  /**
   * Groups multiple store mutations into a single atomic Y.Doc transaction and
   * a single personal UndoManager step.
   */
  transact(fn: () => void, options: MutationOptions = {}): boolean {
    if (this.destroyed || this.readOnly) return false;
    const origin = options.origin ?? LOCAL_ORIGIN;
    const isOutermost = this.txDepth === 0;
    this.txDepth += 1;
    try {
      this.doc.transact(() => {
        fn();
      }, origin);
    } finally {
      this.txDepth -= 1;
    }

    if (isOutermost && origin === LOCAL_ORIGIN && !options.coalesce) {
      this.undoManager.stopCapturing();
    }
    return true;
  }

  /**
   * Atomically commits targeted per-shape patches (and optional additions/deletions)
   * against the CURRENT live canonical `Y.Doc` state in ONE transaction (1 undo step).
   * Shapes added, modified, or deleted concurrently by remote peers are 100% preserved.
   */
  commitShapePatches(
    patches: ReadonlyArray<ShapePatchEntry>,
    options: CommitShapePatchesOptions = {},
  ): boolean {
    if (this.destroyed || this.readOnly) return false;
    const hadPreview = this.hasLocalPreview();
    this.localPreviewPatches.clear();
    this.localPreviewAdditions = [];
    this.cancelEphemeralTimer();
    this.flushEphemeralImmediate({ dragging: null, drawingStroke: null });

    const origin = options.origin ?? LOCAL_ORIGIN;
    const additions = options.additions ?? [];
    const deleteIds = options.deleteIds ?? [];
    let changed = false;

    if (patches.length > 0 || additions.length > 0 || deleteIds.length > 0) {
      this.runWriteTx(origin, options.coalesce, () => {
        for (const id of deleteIds) {
          if (this.yShapes.has(id)) {
            this.yShapes.delete(id);
            changed = true;
          }
        }

        if (additions.length > 0) {
          const currentIndexed = readIndexedShapesFromYDoc(this.doc);
          let lastFrameKey = this.findLastSortKey(currentIndexed, true);
          let lastOtherKey = this.findLastSortKey(currentIndexed, false);

          for (const shape of additions) {
            const existing = this.yShapes.get(shape.id);
            if (existing) {
              if (writeShapeToYMap(existing, shape, undefined, this.codecOptions)) {
                changed = true;
              }
            } else {
              const isFrame = shape.type === 'frame';
              const [sortKey] = generateSortKeysBetween(
                isFrame ? lastFrameKey : lastOtherKey,
                null,
                1,
              );
              if (isFrame) lastFrameKey = sortKey;
              else lastOtherKey = sortKey;
              this.yShapes.set(shape.id, shapeToYMap(shape, sortKey, this.codecOptions));
              changed = true;
            }
          }
        }

        const textEdit = patches.some(({ patch }) => 'text' in patch || 'title' in patch);
        for (const { id, patch } of patches) {
          const yMap = this.yShapes.get(id);
          if (!yMap) continue;
          if (patchShapeYMap(yMap, patch, this.codecOptions)) {
            changed = true;
          }
        }
        if (changed && deleteIds.length) this.repairDeletedStudioShapes(this.committedShapes);
        if (textEdit && this.committedShapes.some(s => s.sourceId || s.pageSlot === 0)) {
          const live = readIndexedShapesFromYDoc(this.doc).map(entry => entry.shape);
          const linked = syncLinkedText(this.committedShapes, live);
          linked.forEach((shape, index) => {
            if (shape === live[index]) return;
            const map = this.yShapes.get(shape.id);
            if (map && writeShapeToYMap(map, shape, undefined, this.codecOptions)) changed = true;
          });
        }
      });
    }

    if (!changed && hadPreview) {
      this.refreshStateAndNotify();
    }

    return changed;
  }

  /**
   * Commits a full `BoardShape[]` array by computing the minimal CRDT diff against
   * the committed `Y.Doc` state in ONE atomic transaction:
   *  - Untouched properties of modified shapes are never overwritten;
   *  - Unchanged order produces zero `_z` writes;
   *  - Clears any active local drag/stroke preview immediately.
   */
  commitShapes(nextShapes: BoardShape[], options: MutationOptions = {}): boolean {
    if (this.destroyed || this.readOnly) return false;
    const hadPreview = this.hasLocalPreview();
    this.localPreviewPatches.clear();
    this.localPreviewAdditions = [];
    this.cancelEphemeralTimer();
    this.flushEphemeralImmediate({ dragging: null, drawingStroke: null });

    const origin = options.origin ?? LOCAL_ORIGIN;
    let changed = false;

    const isOutermost = this.txDepth === 0;
    this.txDepth += 1;
    try {
      this.doc.transact(() => {
        const previous = this.committedShapes;
        const repaired = previous.some(s => s.topicRoot || s.pageSlot !== undefined)
          ? repairStudioDeletion(previous, nextShapes) : nextShapes;
        changed = this.writeFullShapeListInTx(syncLinkedText(previous, repaired));
      }, origin);
    } finally {
      this.txDepth -= 1;
    }

    if (changed && isOutermost && origin === LOCAL_ORIGIN && !options.coalesce) {
      this.undoManager.stopCapturing();
    }

    if (!changed && hadPreview) {
      this.refreshStateAndNotify();
    }

    return changed;
  }

  upsertShape(shape: BoardShape, options: MutationOptions = {}): boolean {
    return this.upsertShapes([shape], options);
  }

  upsertShapes(shapes: readonly BoardShape[], options: MutationOptions = {}): boolean {
    if (this.destroyed || this.readOnly || shapes.length === 0) return false;
    const origin = options.origin ?? LOCAL_ORIGIN;
    let changed = false;

    this.runWriteTx(origin, options.coalesce, () => {
      const currentIndexed = readIndexedShapesFromYDoc(this.doc);
      let lastFrameKey = this.findLastSortKey(currentIndexed, true);
      let lastOtherKey = this.findLastSortKey(currentIndexed, false);

      for (const shape of shapes) {
        const existing = this.yShapes.get(shape.id);
        if (existing) {
          if (writeShapeToYMap(existing, shape, undefined, this.codecOptions)) {
            changed = true;
          }
        } else {
          const isFrame = shape.type === 'frame';
          const [sortKey] = generateSortKeysBetween(isFrame ? lastFrameKey : lastOtherKey, null, 1);
          if (isFrame) lastFrameKey = sortKey;
          else lastOtherKey = sortKey;
          this.yShapes.set(shape.id, shapeToYMap(shape, sortKey, this.codecOptions));
          changed = true;
        }
      }
    });

    return changed;
  }

  updateShape(id: string, patch: Partial<BoardShape>, options: MutationOptions = {}): boolean {
    return this.updateShapes([{ id, patch }], options);
  }

  updateShapes(
    patches: ReadonlyArray<{ id: string; patch: Partial<BoardShape> }>,
    options: MutationOptions = {},
  ): boolean {
    if (this.destroyed || this.readOnly || patches.length === 0) return false;
    const origin = options.origin ?? LOCAL_ORIGIN;
    let changed = false;

    this.runWriteTx(origin, options.coalesce, () => {
      for (const { id, patch } of patches) {
        const yMap = this.yShapes.get(id);
        if (!yMap) continue;
        if (patchShapeYMap(yMap, patch, this.codecOptions)) {
          changed = true;
        }
      }
    });

    return changed;
  }

  /**
   * Atomically deletes target shapes (and optionally unlocked frame children),
   * unbinds surviving connectors referencing deleted shapes, and clears dangling
   * `frameId` references — all in a single Y.Doc transaction and single Undo step.
   */
  deleteShapes(
    ids: readonly string[],
    options: MutationOptions & { includeFrameChildren?: boolean } = {},
  ): boolean {
    if (this.destroyed || this.readOnly || ids.length === 0) return false;
    const origin = options.origin ?? LOCAL_ORIGIN;
    let changed = false;

    this.clearLocalPreview(false);

    this.runWriteTx(origin, options.coalesce, () => {
      const currentShapes = readIndexedShapesFromYDoc(this.doc).map((entry) => entry.shape);
      const targetIds = options.includeFrameChildren
        ? expandIdsWithFrameChildren(currentShapes, ids)
        : [...ids];
      const deleteSet = new Set(targetIds);

      for (const id of deleteSet) {
        if (this.yShapes.has(id)) {
          this.yShapes.delete(id);
          changed = true;
        }
      }

      if (!changed) return;

      // Unbind surviving connectors and clear dangling frame references in the same transaction.
      for (const shape of currentShapes) {
        if (deleteSet.has(shape.id)) continue;
        const yMap = this.yShapes.get(shape.id);
        if (!yMap) continue;

        if (shape.type === 'connector') {
          const patch: Partial<Extract<BoardShape, { type: 'connector' }>> = {};
          let connectorChanged = false;
          if (shape.startBindingId && deleteSet.has(shape.startBindingId)) {
            patch.startBindingId = undefined;
            patch.startBindingPoint = undefined;
            patch.startAnchor = undefined;
            connectorChanged = true;
          }
          if (shape.endBindingId && deleteSet.has(shape.endBindingId)) {
            patch.endBindingId = undefined;
            patch.endBindingPoint = undefined;
            patch.endAnchor = undefined;
            connectorChanged = true;
          }
          if (connectorChanged) {
            patchShapeYMap(yMap, patch, this.codecOptions);
          }
        } else if (shape.frameId && deleteSet.has(shape.frameId)) {
          patchShapeYMap(yMap, { frameId: undefined }, this.codecOptions);
        }
      }
      this.repairDeletedStudioShapes(currentShapes);
    });

    return changed;
  }

  private repairDeletedStudioShapes(previous: BoardShape[]) {
    if (!previous.some(s => s.topicRoot || s.pageSlot !== undefined)) return;
    const live = readIndexedShapesFromYDoc(this.doc).map(entry => entry.shape);
    const repaired = repairStudioDeletion(previous, live);
    if (repaired !== live) this.writeFullShapeListInTx(repaired);
  }

  /**
   * Atomically translates target shapes (and frame children when `includeFrameChildren !== false`)
   * in a single Y.Doc transaction. Bound connectors are not unnecessarily rewritten because
   * `getConnectorPointsForShapes()` recomputes them dynamically at render time.
   */
  moveShapes(
    ids: readonly string[],
    dx: number,
    dy: number,
    options: MutationOptions & { includeFrameChildren?: boolean } = {},
  ): boolean {
    if (this.destroyed || this.readOnly || ids.length === 0 || (dx === 0 && dy === 0)) {
      return false;
    }
    const origin = options.origin ?? LOCAL_ORIGIN;
    const includeFrameChildren = options.includeFrameChildren ?? true;
    let changed = false;

    this.clearLocalPreview(false);

    this.runWriteTx(origin, options.coalesce, () => {
      const currentShapes = readIndexedShapesFromYDoc(this.doc).map((entry) => entry.shape);
      const expanded = includeFrameChildren
        ? expandIdsWithFrameChildren(currentShapes, ids)
        : [...ids];
      const moveSet = new Set(expanded);

      for (const shape of currentShapes) {
        if (!moveSet.has(shape.id) || shape.locked) continue;
        const yMap = this.yShapes.get(shape.id);
        if (!yMap) continue;

        if (shape.type === 'pen') {
          const nextPoints = shape.points.map((v, idx) => v + (idx % 2 === 0 ? dx : dy));
          if (patchShapeYMap(yMap, { points: nextPoints }, this.codecOptions)) {
            changed = true;
          }
        } else if (shape.type === 'connector') {
          if (!shape.startBindingId && !shape.endBindingId) {
            // Unbound free connector: translate all points.
            const nextPoints = shape.points.map((v, idx) => v + (idx % 2 === 0 ? dx : dy));
            if (patchShapeYMap(yMap, { points: nextPoints }, this.codecOptions)) {
              changed = true;
            }
          } else if (shape.startBindingId && shape.endBindingId) {
            // Bound on both ends: endpoints recompute dynamically from bound shapes.
            // Only translate custom curve control point Q when both endpoints move together.
            if (
              shape.routing === 'curve' &&
              shape.points.length >= 6 &&
              moveSet.has(shape.startBindingId) &&
              moveSet.has(shape.endBindingId)
            ) {
              const nextPoints = shape.points.slice();
              nextPoints[2] += dx;
              nextPoints[3] += dy;
              if (patchShapeYMap(yMap, { points: nextPoints }, this.codecOptions)) {
                changed = true;
              }
            }
          } else if (shape.points.length >= 4) {
            // Half-bound connector explicitly moved: translate only unbound end + curve control point.
            const nextPoints = shape.points.slice();
            if (!shape.startBindingId) {
              nextPoints[0] += dx;
              nextPoints[1] += dy;
            }
            if (!shape.endBindingId) {
              nextPoints[nextPoints.length - 2] += dx;
              nextPoints[nextPoints.length - 1] += dy;
            }
            if (shape.routing === 'curve' && nextPoints.length >= 6) {
              nextPoints[2] += dx;
              nextPoints[3] += dy;
            }
            if (patchShapeYMap(yMap, { points: nextPoints }, this.codecOptions)) {
              changed = true;
            }
          }
        } else {
          if (patchShapeYMap(yMap, { x: shape.x + dx, y: shape.y + dy }, this.codecOptions)) {
            changed = true;
          }
        }
      }
    });

    return changed;
  }

  groupShapes(ids: readonly string[], groupId?: string, options: MutationOptions = {}): string | null {
    if (this.destroyed || this.readOnly) return null;
    const uniqueIds = Array.from(new Set(ids)).filter((id) => {
      const yMap = this.yShapes.get(id);
      return Boolean(yMap && yMap.get('locked') !== true);
    });
    if (uniqueIds.length < 2) return null;

    const nextGroupId = groupId ?? `group-${Math.random().toString(36).slice(2, 10)}`;
    const origin = options.origin ?? LOCAL_ORIGIN;
    let changed = false;

    this.runWriteTx(origin, options.coalesce, () => {
      for (const id of uniqueIds) {
        const yMap = this.yShapes.get(id);
        if (yMap && patchShapeYMap(yMap, { groupId: nextGroupId }, this.codecOptions)) {
          changed = true;
        }
      }
    });

    return changed ? nextGroupId : null;
  }

  ungroupShapes(ids: readonly string[], options: MutationOptions = {}): boolean {
    if (this.destroyed || this.readOnly || ids.length === 0) return false;
    const origin = options.origin ?? LOCAL_ORIGIN;
    let changed = false;

    this.runWriteTx(origin, options.coalesce, () => {
      const groupIds = new Set<string>();
      for (const id of ids) {
        const yMap = this.yShapes.get(id);
        const gid = yMap?.get('groupId');
        if (typeof gid === 'string' && gid.length > 0) {
          groupIds.add(gid);
        }
      }
      if (groupIds.size === 0) return;

      this.yShapes.forEach((yMap) => {
        const gid = yMap.get('groupId');
        if (typeof gid === 'string' && groupIds.has(gid)) {
          if (patchShapeYMap(yMap, { groupId: undefined }, this.codecOptions)) {
            changed = true;
          }
        }
      });
    });

    return changed;
  }

  // ── Fractional Z-Order Operations ──

  reorderShapes(ids: readonly string[], move: ZOrderMove, options: MutationOptions = {}): boolean {
    if (this.destroyed || this.readOnly || ids.length === 0) return false;
    const origin = options.origin ?? LOCAL_ORIGIN;
    const targetSet = new Set(ids);
    let changed = false;

    this.runWriteTx(origin, options.coalesce, () => {
      const indexed = readIndexedShapesFromYDoc(this.doc);
      const frameEntries = indexed.filter((entry) => entry.shape.type === 'frame');
      const otherEntries = indexed.filter((entry) => entry.shape.type !== 'frame');

      const applyBucketReorder = (bucket: typeof indexed) => {
        const bucketIds = new Set(bucket.map((e) => e.shape.id).filter((id) => targetSet.has(id)));
        if (bucketIds.size === 0) return;
        const currentList = bucket.map((e) => e.shape);
        const reordered = reorderShapeList(currentList, bucketIds, move);
        if (reordered === currentList) return;

        const assignments = computeMinimalSortKeyAssignments(
          bucket.map((e) => ({ id: e.shape.id, sortKey: e.sortKey })),
          reordered.map((s) => s.id),
        );
        for (const [id, sortKey] of assignments) {
          const yMap = this.yShapes.get(id);
          if (yMap && yMap.get(SORT_KEY_FIELD) !== sortKey) {
            yMap.set(SORT_KEY_FIELD, sortKey);
            changed = true;
          }
        }
      };

      applyBucketReorder(frameEntries);
      applyBucketReorder(otherEntries);
    });

    return changed;
  }

  bringToFront(ids: string | readonly string[], options?: MutationOptions): boolean {
    return this.reorderShapes(Array.isArray(ids) ? ids : [ids], 'front', options);
  }

  sendToBack(ids: string | readonly string[], options?: MutationOptions): boolean {
    return this.reorderShapes(Array.isArray(ids) ? ids : [ids], 'back', options);
  }

  bringForward(ids: string | readonly string[], options?: MutationOptions): boolean {
    return this.reorderShapes(Array.isArray(ids) ? ids : [ids], 'forward', options);
  }

  sendBackward(ids: string | readonly string[], options?: MutationOptions): boolean {
    return this.reorderShapes(Array.isArray(ids) ? ids : [ids], 'backward', options);
  }

  // ── Non-Tracked System Updates & Snapshot Hydration ──

  /**
   * Applies shape changes using a non-tracked origin (default: `SYSTEM_ASYNC_ORIGIN`),
   * e.g., bookmark unfurl metadata backfill, language seed translation, or article title sync.
   * Never pollutes the personal `UndoManager` stack.
   */
  replaceShapesWithoutHistory(
    nextShapes: BoardShape[],
    origin: BoardTransactionOrigin = SYSTEM_ASYNC_ORIGIN,
  ): boolean {
    if (this.destroyed || this.readOnly) return false;
    let changed = false;
    this.doc.transact(() => {
      changed = this.writeFullShapeListInTx(nextShapes);
    }, origin);
    return changed;
  }

  /**
   * Rewrites existing shapes in-place without creating an undo entry (default: `SYSTEM_MIGRATION_ORIGIN`),
   * e.g., replacing embedded image `data:` URLs with uploaded `/board-files/...` URLs.
   */
  rewriteShapesWithoutHistory(
    transform: (shapes: BoardShape[]) => BoardShape[],
    origin: BoardTransactionOrigin = SYSTEM_MIGRATION_ORIGIN,
  ): boolean {
    if (this.destroyed || this.readOnly) return false;
    const current = this.committedShapes;
    const next = transform(current);
    if (next === current) return false;
    return this.replaceShapesWithoutHistory(next, origin);
  }

  setMeta(
    patch: Partial<BoardMeta>,
    options: { tracked?: boolean; origin?: BoardTransactionOrigin } = {},
  ): boolean {
    if (this.destroyed || this.readOnly) return false;
    const origin = options.origin ?? (options.tracked ? LOCAL_ORIGIN : SYSTEM_ASYNC_ORIGIN);
    let changed = false;
    this.runWriteTx(origin, false, () => {
      changed = writeMetaToYDoc(this.doc, patch);
    });
    return changed;
  }

  /**
   * Hydrates the Y.Doc from a full `BoardSnapshot` using `HYDRATE_ORIGIN`.
   * Allowed even in read-only mode (initial load / board switch / version preview).
   * Clears `UndoManager` by default so hydration is never undoable.
   */
  hydrateFromSnapshot(
    snapshot: BoardSnapshot,
    options: { clearHistory?: boolean } = {},
  ): void {
    if (this.destroyed) return;
    this.localPreviewPatches.clear();
    this.localPreviewAdditions = [];
    this.cancelEphemeralTimer();
    this.flushEphemeralImmediate({ dragging: null, drawingStroke: null });

    hydrateYDocFromSnapshot(this.doc, snapshot, {
      ...this.codecOptions,
      origin: HYDRATE_ORIGIN,
    });

    if (options.clearHistory ?? true) {
      this.undoManager.clear();
    }
    this.markSynced();
    this.refreshStateAndNotify();
  }

  resetShapes(shapes: BoardShape[], metaPatch?: Partial<BoardMeta>): void {
    if (this.destroyed) return;
    this.localPreviewPatches.clear();
    this.localPreviewAdditions = [];
    this.cancelEphemeralTimer();
    this.flushEphemeralImmediate({ dragging: null, drawingStroke: null });

    this.doc.transact(() => {
      for (const key of Array.from(this.yShapes.keys())) {
        this.yShapes.delete(key);
      }
      if (shapes.length > 0) {
        this.writeFullShapeListInTx(shapes);
      }
      if (metaPatch) {
        writeMetaToYDoc(this.doc, metaPatch);
      }
    }, HYDRATE_ORIGIN);

    this.undoManager.clear();
    this.markSynced();
    this.refreshStateAndNotify();
  }

  /**
   * Replaces the underlying `Y.Doc`, `UndoManager`, and `Awareness` with brand-new
   * empty clock-0 instances before attaching a remote `BunWebSocketProvider`.
   * Prevents pre-connect local seed/hydration clocks from creating causal gaps
   * when incremental updates are later sent to the server room.
   */
  reinitializeForRemoteSync(): void {
    if (this.destroyed) return;
    this.localPreviewPatches.clear();
    this.localPreviewAdditions = [];
    this.cancelEphemeralTimer();
    this.detachProvider();

    this._doc.off('update', this.handleDocUpdate);
    this._doc.off('afterTransaction', this.handleAfterTransaction);
    this._undoManager.off('stack-item-added', this.handleUndoStackChange);
    this._undoManager.off('stack-item-popped', this.handleUndoStackChange);
    this._undoManager.off('stack-cleared', this.handleUndoStackChange);
    this._awareness.off('change', this.handleAwarenessChange);

    this._undoManager.destroy();
    if (this.ownsAwareness) {
      this._awareness.destroy();
    }
    if (this.ownsDoc) {
      this._doc.destroy();
    }

    this.ownsDoc = true;
    this.ownsAwareness = true;
    this._doc = new Y.Doc();
    this._yShapes = getShapesYMap(this._doc);
    this._yMeta = getMetaYMap(this._doc);
    this._awareness = new awarenessProtocol.Awareness(this._doc);
    this._undoManager = new Y.UndoManager([this._yShapes, this._yMeta], {
      trackedOrigins: new Set<unknown>([LOCAL_ORIGIN]),
      captureTimeout: this.captureTimeout,
    });

    this.committedShapes = [];
    this.meta = readMetaFromYDoc(this._doc);
    this.remotePresences = [];
    this.remoteDrags = {};
    this.lastPublishedEphemeral = { dragging: null, drawingStroke: null };
    this.unsyncedLocalChanges = false;
    this.lastSyncedStateVector = Y.encodeStateVector(this._doc);

    this._doc.on('update', this.handleDocUpdate);
    this._doc.on('afterTransaction', this.handleAfterTransaction);
    this._undoManager.on('stack-item-added', this.handleUndoStackChange);
    this._undoManager.on('stack-item-popped', this.handleUndoStackChange);
    this._undoManager.on('stack-cleared', this.handleUndoStackChange);
    this._awareness.on('change', this.handleAwarenessChange);

    this.refreshStateAndNotify();
  }

  // ── Personal-Scoped Undo / Redo (AC-04) ──

  undo(): boolean {
    if (this.destroyed || this.readOnly || this.undoManager.undoStack.length === 0) {
      return false;
    }
    this.clearLocalPreview(false);
    const undone = this.undoManager.undo();
    return Boolean(undone);
  }

  redo(): boolean {
    if (this.destroyed || this.readOnly || this.undoManager.redoStack.length === 0) {
      return false;
    }
    this.clearLocalPreview(false);
    const redone = this.undoManager.redo();
    return Boolean(redone);
  }

  clearHistory(): void {
    this.undoManager.clear();
    this.refreshStateAndNotify();
  }

  stopCapturing(): void {
    this.undoManager.stopCapturing();
  }

  // ── Remote Sync & Provider Mounting Interfaces (Wave 3/4 Ready) ──

  applyRemoteUpdate(update: Uint8Array): void {
    if (this.destroyed || update.byteLength === 0) return;
    Y.applyUpdate(this.doc, update, REMOTE_ORIGIN);
  }

  encodeStateAsUpdate(targetStateVector?: Uint8Array): Uint8Array {
    return targetStateVector
      ? Y.encodeStateAsUpdate(this.doc, targetStateVector)
      : Y.encodeStateAsUpdate(this.doc);
  }

  encodeStateVector(): Uint8Array {
    return Y.encodeStateVector(this.doc);
  }

  onLocalUpdate(listener: (update: Uint8Array, origin: unknown) => void): () => void {
    this.localUpdateListeners.add(listener);
    return () => {
      this.localUpdateListeners.delete(listener);
    };
  }

  attachProvider(provider: BoardSyncProvider): () => void {
    if (this.destroyed) {
      return () => {};
    }
    if (this.provider && this.provider !== provider) {
      this.detachProvider();
    }
    this.provider = provider;
    provider.connect?.();
    this.refreshStateAndNotify();
    return () => {
      if (this.provider === provider) {
        this.detachProvider();
      }
    };
  }

  detachProvider(): void {
    if (!this.provider) return;
    const prev = this.provider;
    this.provider = null;
    prev.disconnect?.();
    this.refreshStateAndNotify();
  }

  // ── Optional Short-Term Offline Persistence (y-indexeddb) & AC-06 Data Protection ──

  /**
   * Enables `y-indexeddb` offline buffering for an authenticated authorized board.
   * Safe no-op returning `false` when `indexedDB` is unavailable (SSR / Node tests).
   */
  async enableIndexedDbPersistence(dbName: string): Promise<boolean> {
    if (this.destroyed || typeof indexedDB === 'undefined') {
      return false;
    }
    await this.disableIndexedDbPersistence();
    const persistence = new IndexeddbPersistence(dbName, this.doc);
    this.indexedDbPersistence = persistence;
    await persistence.whenSynced;
    this.refreshStateAndNotify();
    return true;
  }

  async disableIndexedDbPersistence(): Promise<void> {
    if (!this.indexedDbPersistence) return;
    const current = this.indexedDbPersistence;
    this.indexedDbPersistence = null;
    await current.destroy();
  }

  markSynced(): void {
    this.lastSyncedStateVector = Y.encodeStateVector(this.doc);
    if (this.unsyncedLocalChanges) {
      this.unsyncedLocalChanges = false;
      this.refreshStateAndNotify();
    }
  }

  hasUnsyncedLocalChanges(): boolean {
    return this.unsyncedLocalChanges;
  }

  getUnsyncedUpdate(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc, this.lastSyncedStateVector);
  }

  exportSnapshot(overrides?: {
    boardId?: string;
    workspaceId?: string;
    projectId?: string;
    name?: string;
    language?: Language;
    savedAt?: string;
    viewport?: { scale: number; position: Point };
  }): BoardSnapshot {
    return exportSnapshotFromYDoc(this.doc, overrides);
  }

  /**
   * Exports a `.whiteboard.json`-compatible JSON string of the current local Y.Doc state
   * (used by AC-06 permission-revoked / offline backup protection dialogs).
   */
  exportSnapshotJson(overrides?: {
    boardId?: string;
    workspaceId?: string;
    projectId?: string;
    name?: string;
    language?: Language;
    savedAt?: string;
    viewport?: { scale: number; position: Point };
  }): string {
    return JSON.stringify(this.exportSnapshot(overrides), null, 2);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cancelEphemeralTimer();
    this.detachProvider();
    void this.disableIndexedDbPersistence();

    this.doc.off('update', this.handleDocUpdate);
    this.doc.off('afterTransaction', this.handleAfterTransaction);
    this.undoManager.off('stack-item-added', this.handleUndoStackChange);
    this.undoManager.off('stack-item-popped', this.handleUndoStackChange);
    this.undoManager.off('stack-cleared', this.handleUndoStackChange);
    this.awareness.off('change', this.handleAwarenessChange);

    this.undoManager.destroy();
    if (this.ownsAwareness) {
      this.awareness.destroy();
    }
    if (this.ownsDoc) {
      this.doc.destroy();
    }

    this.stateListeners.clear();
    this.localUpdateListeners.clear();
    this.localEphemeralListeners.clear();
  }

  // ── Internal Helpers ──

  private runWriteTx(origin: BoardTransactionOrigin, coalesce: boolean | undefined, fn: () => void): void {
    const isOutermost = this.txDepth === 0;
    this.txDepth += 1;
    try {
      this.doc.transact(fn, origin);
    } finally {
      this.txDepth -= 1;
    }

    if (isOutermost && origin === LOCAL_ORIGIN && !coalesce) {
      this.undoManager.stopCapturing();
    }
  }

  private findLastSortKey(indexed: ReadonlyArray<{ shape: BoardShape; sortKey: string }>, isFrame: boolean): string | null {
    for (let i = indexed.length - 1; i >= 0; i -= 1) {
      if ((indexed[i].shape.type === 'frame') === isFrame) {
        return indexed[i].sortKey;
      }
    }
    return null;
  }

  /**
   * Diffs `nextShapes` against `this.yShapes` inside an active transaction.
   * Returns true iff at least one mutation occurred.
   */
  private writeFullShapeListInTx(nextShapes: readonly BoardShape[]): boolean {
    const currentIndexed = readIndexedShapesFromYDoc(this.doc);
    const currentFrames = currentIndexed.filter((e) => e.shape.type === 'frame');
    const currentOthers = currentIndexed.filter((e) => e.shape.type !== 'frame');

    const nextFrames: BoardShape[] = [];
    const nextOthers: BoardShape[] = [];
    const nextIds = new Set<string>();

    for (const shape of nextShapes) {
      if (nextIds.has(shape.id)) continue;
      nextIds.add(shape.id);
      if (shape.type === 'frame') nextFrames.push(shape);
      else nextOthers.push(shape);
    }

    let changed = false;

    // 1. Delete removed shapes
    for (const existingId of Array.from(this.yShapes.keys())) {
      if (!nextIds.has(existingId)) {
        this.yShapes.delete(existingId);
        changed = true;
      }
    }

    // 2. Compute minimal `_z` assignments per bucket (frames vs non-frames)
    const frameKeyUpdates = computeMinimalSortKeyAssignments(
      currentFrames.map((e) => ({ id: e.shape.id, sortKey: e.sortKey })),
      nextFrames.map((s) => s.id),
    );
    const otherKeyUpdates = computeMinimalSortKeyAssignments(
      currentOthers.map((e) => ({ id: e.shape.id, sortKey: e.sortKey })),
      nextOthers.map((s) => s.id),
    );

    const applyBucket = (bucket: readonly BoardShape[], keyUpdates: Map<string, string>) => {
      for (const shape of bucket) {
        const assignedSortKey = keyUpdates.get(shape.id);
        const existingMap = this.yShapes.get(shape.id);
        if (!existingMap) {
          const sortKey = assignedSortKey ?? generateSortKeysBetween(null, null, 1)[0];
          this.yShapes.set(shape.id, shapeToYMap(shape, sortKey, this.codecOptions));
          changed = true;
        } else if (writeShapeToYMap(existingMap, shape, assignedSortKey, this.codecOptions)) {
          changed = true;
        }
      }
    };

    applyBucket(nextFrames, frameKeyUpdates);
    applyBucket(nextOthers, otherKeyUpdates);

    return changed;
  }

  private handleDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (this.destroyed) return;
    if (origin === REMOTE_ORIGIN || origin === HYDRATE_ORIGIN) {
      return;
    }
    if (!this.unsyncedLocalChanges) {
      // Yjs emits the update after the transaction snapshot was published.
      this.unsyncedLocalChanges = true;
      this.refreshStateAndNotify();
    }
    for (const listener of this.localUpdateListeners) {
      listener(update, origin);
    }
  };

  private handleAfterTransaction = (transaction: Y.Transaction): void => {
    if (this.destroyed) return;
    // Only recompute shapes/meta when something actually changed in the doc.
    if (transaction.changed.size === 0 && transaction.changedParentTypes.size === 0) {
      return;
    }
    this.committedShapes = readIndexedShapesFromYDoc(this.doc).map((entry) => entry.shape);
    this.meta = readMetaFromYDoc(this.doc);
    this.refreshStateAndNotify();
  };

  private handleUndoStackChange = (): void => {
    if (this.destroyed) return;
    this.refreshStateAndNotify();
  };

  private handleAwarenessChange = (): void => {
    if (this.destroyed) return;
    const states = this.awareness.getStates();
    const nextPresences: CollaboratorPresence[] = [];
    const nextRemoteDrags: Record<string, EphemeralShapeTransform> = {};

    states.forEach((rawState, clientId) => {
      if (clientId === this.doc.clientID || !rawState || typeof rawState !== 'object') return;
      const stateRecord = rawState as Record<string, unknown>;
      if (isCollaboratorPresence(stateRecord)) {
        nextPresences.push({ ...stateRecord, clientId });
      }
      const dragging = stateRecord.dragging;
      if (dragging && typeof dragging === 'object' && !Array.isArray(dragging)) {
        for (const [shapeId, rawTransform] of Object.entries(dragging as Record<string, unknown>)) {
          if (
            rawTransform &&
            typeof rawTransform === 'object' &&
            typeof (rawTransform as { x?: unknown }).x === 'number' &&
            typeof (rawTransform as { y?: unknown }).y === 'number'
          ) {
            const t = rawTransform as EphemeralShapeTransform;
            nextRemoteDrags[shapeId] = {
              x: t.x,
              y: t.y,
              ...(typeof t.width === 'number' ? { width: t.width } : {}),
              ...(typeof t.height === 'number' ? { height: t.height } : {}),
              ...(typeof t.rotation === 'number' ? { rotation: t.rotation } : {}),
            };
          }
        }
      }
    });

    this.remotePresences = nextPresences;
    this.remoteDrags = nextRemoteDrags;
    this.refreshStateAndNotify();
  };

  private scheduleEphemeralBroadcast(ephemeral: LocalEphemeralState): void {
    if (areEphemeralStatesEqual(ephemeral, this.lastPublishedEphemeral) && this.pendingEphemeral === null) {
      return;
    }

    if (this.awarenessThrottleMs === 0) {
      this.flushEphemeralImmediate(ephemeral);
      return;
    }

    const now = Date.now();
    const elapsed = now - this.lastEphemeralEmitAt;
    if (elapsed >= this.awarenessThrottleMs && this.ephemeralTimer === null) {
      this.flushEphemeralImmediate(ephemeral);
      return;
    }

    this.pendingEphemeral = ephemeral;
    if (this.ephemeralTimer === null) {
      const waitMs = Math.max(1, this.awarenessThrottleMs - elapsed);
      this.ephemeralTimer = setTimeout(() => {
        this.ephemeralTimer = null;
        if (this.destroyed || !this.pendingEphemeral) return;
        const latest = this.pendingEphemeral;
        this.pendingEphemeral = null;
        this.flushEphemeralImmediate(latest);
      }, waitMs);
    }
  }

  private flushEphemeralImmediate(ephemeral: LocalEphemeralState): void {
    if (this.destroyed) return;
    if (areEphemeralStatesEqual(ephemeral, this.lastPublishedEphemeral)) {
      return;
    }
    this.lastPublishedEphemeral = ephemeral;
    this.lastEphemeralEmitAt = Date.now();

    const currentLocal = (this.awareness.getLocalState() ?? {}) as Record<string, unknown>;
    if (ephemeral.dragging !== null || ephemeral.drawingStroke !== null || 'dragging' in currentLocal || 'drawingStroke' in currentLocal) {
      this.awareness.setLocalState({
        ...currentLocal,
        dragging: ephemeral.dragging,
        drawingStroke: ephemeral.drawingStroke,
      });
    }

    for (const listener of this.localEphemeralListeners) {
      listener(ephemeral);
    }
  }

  private cancelEphemeralTimer(): void {
    if (this.ephemeralTimer !== null) {
      clearTimeout(this.ephemeralTimer);
      this.ephemeralTimer = null;
    }
    this.pendingEphemeral = null;
  }

  private computeRenderedShapes(): BoardShape[] {
    let base: BoardShape[] = this.committedShapes;

    if (this.hasLocalPreview()) {
      const existingIds = new Set<string>();
      const patched = this.committedShapes.map((shape) => {
        existingIds.add(shape.id);
        const patch = this.localPreviewPatches.get(shape.id);
        if (!patch) return shape;
        return { ...shape, ...patch } as BoardShape;
      });
      if (this.localPreviewAdditions.length > 0) {
        for (const added of this.localPreviewAdditions) {
          if (!existingIds.has(added.id)) {
            patched.push(added);
          }
        }
      }
      base = patched;
    }

    const remoteDragKeys = Object.keys(this.remoteDrags);
    if (remoteDragKeys.length === 0) {
      return base;
    }

    if (this.localPreviewPatches.size === 0) {
      return applyEphemeralTransformsToShapes(base, this.remoteDrags);
    }

    const nonConflictingRemote: Record<string, EphemeralShapeTransform> = {};
    for (const id of remoteDragKeys) {
      if (!this.localPreviewPatches.has(id)) {
        nonConflictingRemote[id] = this.remoteDrags[id];
      }
    }
    return applyEphemeralTransformsToShapes(base, nonConflictingRemote);
  }

  private buildStateSnapshot(): BoardStoreState {
    return {
      shapes: this.committedShapes,
      renderedShapes: this.computeRenderedShapes(),
      committedShapes: this.committedShapes,
      meta: this.meta,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      readOnly: this.readOnly,
      role: this.role,
      effectiveMode: this.effectiveMode,
      hasUnsyncedLocalChanges: this.unsyncedLocalChanges,
      remoteSyncActive: this.provider !== null,
      remotePresences: this.remotePresences,
    };
  }

  private refreshStateAndNotify(): void {
    this.stateSnapshot = this.buildStateSnapshot();
    for (const listener of this.stateListeners) {
      listener();
    }
  }
}
