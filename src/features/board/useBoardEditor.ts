import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { messages } from '@/i18n';
import type { RouterContext } from '@/routeTree';
import type { BoardShape, BoardSnapshot, BoardStyle, Language, Point, Tool } from '@/types';
import { useBoardCollaborationStore } from '@/features/collaboration';
import { createBoardId } from '@/features/home/homeUtils';
import { DEFAULT_BOARD_STYLE } from './defaultStyle';
import { applyStylePatch } from './shapeStyle';
import { isTextBearingShape } from './shapeKinds';
import { updateShapeTextAndAutoHeight } from './textSizing';

export function initialBoardViewport() {
  return {
    scale: 1,
    position: { x: window.innerWidth / 2 - 60, y: window.innerHeight / 2 + 24 },
  };
}

export function useBoardEditor({ language, t, onLanguageChange }: RouterContext) {
  const [boardId, setBoardId] = useState(() => createBoardId());
  const [workspaceId, setWorkspaceId] = useState('default');
  const [projectId, setProjectId] = useState('default');
  const [boardName, setBoardName] = useState<string>(() => t.appTitle);
  const [activeTool, setActiveTool] = useState<Tool>('select');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const setSelectedId = useCallback((id?: string) => setSelectedIds(id ? [id] : []), []);
  const [style, setStyle] = useState<BoardStyle>(DEFAULT_BOARD_STYLE);
  const [boardChangeVersion, setBoardChangeVersion] = useState(0);
  const [presenting, setPresenting] = useState(false);
  const [presentationIndex, setPresentationIndex] = useState(0);
  const [followingUserId, setFollowingUserId] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState<Point>(() => initialBoardViewport().position);
  const boardChangeVersionRef = useRef(0);
  const markBoardDirty = useCallback(() => {
    boardChangeVersionRef.current += 1;
    setBoardChangeVersion(boardChangeVersionRef.current);
  }, []);

  const history = useBoardCollaborationStore({
    initialShapes: [],
    initialMeta: {
      version: 1,
      boardId,
      workspaceId,
      projectId,
      name: boardName,
      language,
    },
    markBoardDirty,
  });
  const {
    store: collaborationStore, shapes, meta: collabMeta, remoteSyncActive,
    readOnly: collabReadOnly, commitShapes, undoHistory, redoHistory, replaceCurrentShapes,
  } = history;

  // Keep boardName synced with remote Y.Doc meta updates.
  useEffect(() => {
    if (!remoteSyncActive) return;
    if (collabMeta.name && collabMeta.name !== boardName) {
      setBoardName(collabMeta.name);
    }
  }, [boardName, collabMeta.name, remoteSyncActive]);

  const selectedShapes = useMemo(() => {
    if (selectedIds.length === 0) return [];
    const selected = new Set(selectedIds);
    return shapes.filter((shape) => selected.has(shape.id));
  }, [selectedIds, shapes]);
  const selectedShape = useMemo(
    () => selectedShapes.find((shape) => shape.id === selectedIds[0]) ?? selectedShapes[0],
    [selectedIds, selectedShapes],
  );
  const snapshot = useMemo<BoardSnapshot>(
    () => ({
      version: 1,
      boardId,
      workspaceId,
      projectId,
      name: boardName.trim() || t.appTitle,
      savedAt: new Date().toISOString(),
      language,
      shapes,
      viewport: {
        scale,
        position,
      },
    }),
    [
      boardId,
      boardName,
      language,
      position,
      projectId,
      scale,
      shapes,
      t.appTitle,
      workspaceId,
    ],
  );

  const handleLanguageChange = (nextLanguage: Language) => {
    const currentMessages = messages[language];
    const nextMessages = messages[nextLanguage];
    const translateSeedContent = (items: BoardShape[]) =>
      items.map((shape) => {
        if (
          shape.id === 'sticky-1' &&
          shape.type === 'sticky' &&
          shape.text === currentMessages.seedSticky
        ) {
          return { ...shape, text: nextMessages.seedSticky };
        }

        if (
          shape.id === 'text-1' &&
          shape.type === 'text' &&
          shape.text === currentMessages.seedText
        ) {
          return { ...shape, text: nextMessages.seedText };
        }

        return shape;
      });

    const nextShapes = translateSeedContent(shapes);
    replaceCurrentShapes(nextShapes);
    collaborationStore.setMeta({ language: nextLanguage });
    markBoardDirty();
    onLanguageChange(nextLanguage);
  };

  const handleUndo = () => {
    if (undoHistory()) setSelectedId(undefined);
  };

  const handleRedo = () => {
    if (redoHistory()) setSelectedId(undefined);
  };

  const updateViewport = ({
    scale: nextScale,
    position: nextPosition,
  }: {
    scale?: number;
    position?: Point;
  }) => {
    setFollowingUserId((prev) => (prev !== null ? null : prev));
    if (nextScale !== undefined) setScale(nextScale);
    if (nextPosition) setPosition(nextPosition);
    markBoardDirty();
  };

  const resetView = () => updateViewport(initialBoardViewport());

  const handleBoardNameChange = (name: string) => {
    if (collabReadOnly) return;
    setBoardName(name);
    collaborationStore.setMeta({ name });
    markBoardDirty();
  };

  const clearBoard = () => {
    if (collabReadOnly) return;
    commitShapes([]);
    setSelectedId(undefined);
  };

  const handleStyleChange = (patch: Partial<BoardStyle>) => {
    setStyle((current) => ({ ...current, ...patch }));
    if (selectedShapes.length === 0) return;
    const next = applyStylePatch(shapes, new Set(selectedShapes.map((shape) => shape.id)), patch);
    if (next.some((shape, index) => shape !== shapes[index])) commitShapes(next);
  };

  const handleTextChange = (text: string) => {
    if (!selectedShape || selectedShapes.length !== 1 || !isTextBearingShape(selectedShape)) return;

    commitShapes(
      shapes.map((shape) =>
        shape.id === selectedShape.id && isTextBearingShape(shape) ? updateShapeTextAndAutoHeight(shape, text) : shape,
      ),
    );
  };

  return {
    boardId, setBoardId, workspaceId, setWorkspaceId, projectId, setProjectId,
    boardName, setBoardName, snapshot, history, markBoardDirty, boardChangeVersion,
    boardChangeVersionRef, setSelectedId, setSelectedIds, setActiveTool,
    setPosition, setScale, followingUserId, setFollowingUserId,
    setPresenting, setPresentationIndex,
    context: {
      activeTool, boardName, position, scale, selectedIds, selectedShape, selectedShapes,
      shapes, snapshot, style, presenting, presentationIndex, collaborationStore, remoteSyncActive,
      renderedShapes: history.renderedShapes,
      canRedo: history.canRedo,
      canUndo: history.canUndo,
      collabReadOnly,
      collabRole: history.role,
      collabEffectiveMode: history.effectiveMode,
      collabRemotePresences: history.remotePresences,
      onBoardNameChange: handleBoardNameChange,
      onLanguageChange: handleLanguageChange,
      onRedo: handleRedo,
      onSelect: setSelectedId,
      onSelectionChange: setSelectedIds,
      onShapesChange: commitShapes,
      onShapesPreview: history.previewShapes,
      onShapesPreviewPatches: history.previewShapePatches,
      onShapesCommitPatches: history.commitShapePatches,
      onStyleChange: handleStyleChange,
      onTextChange: handleTextChange,
      onToolChange: setActiveTool,
      onUndo: handleUndo,
      onViewportChange: updateViewport,
      resetView,
      clearBoard,
    },
  };
}

export type BoardEditor = ReturnType<typeof useBoardEditor>;
