import { StrictMode, useCallback, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { BoardShape, Point, Tool } from '../src/types';
import { CanvasBoard } from '../src/features/board/components/CanvasBoard';
import { DEFAULT_BOARD_STYLE } from '../src/features/board/defaultStyle';
import { useBoardHistory } from '../src/features/board/useBoardHistory';
import type { PngExportResult } from '../src/features/board/pngExport';
import { messages } from '../src/i18n';
import '../src/tailwind.css';

const COLORS = ['#dbeafe', '#dcfce7', '#fef3c7', '#fce7f3', '#ede9fe'];

export function createFixtureShapes(count: number): BoardShape[] {
  const columns = 25;
  const spacingX = 220;
  const spacingY = 140;
  const startX = -((Math.min(count, columns) - 1) * spacingX) / 2;
  const startY = -((Math.ceil(count / columns) - 1) * spacingY) / 2;

  return Array.from({ length: count }, (_, index): BoardShape => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = startX + column * spacingX;
    const y = startY + row * spacingY;
    const id = `shape-${index}`;
    const color = COLORS[index % COLORS.length];

    if (index % 20 === 19) {
      return { id, type: 'connector', points: [x, y, x + 160, y + 60], stroke: '#64748b', strokeWidth: 2 };
    }
    if (index % 11 === 11) {
      return { id, type: 'pen', points: [x, y, x + 35, y - 25, x + 75, y + 20, x + 120, y], stroke: '#2563eb', strokeWidth: 3 };
    }
    if (index % 10 === 9) {
      return { id, type: 'sticky', x, y, width: 160, height: 100, fill: color, text: `Sticky ${index}`, fontSize: 18 };
    }
    if (index % 7 === 7) {
      return { id, type: 'text', x, y, text: `Label ${index}`, fill: '#334155', fontSize: 20 };
    }
    return {
      id,
      type: 'rectangle',
      x,
      y,
      width: 160,
      height: 90,
      fill: color,
      stroke: '#475569',
      strokeWidth: 2,
      opacity: 1,
      text: `Box ${index}`,
      fontSize: 18,
    };
  });
}

function CanvasHarness() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const count = Math.max(0, Math.min(2000, Number(params.get('count')) || 12));
  const readOnly = params.get('readOnly') === '1';
  const initialShapes = useMemo(() => createFixtureShapes(count), [count]);
  const [activeTool, setActiveTool] = useState<Tool>('select');
  const [toolLocked, setToolLocked] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [viewport, setViewport] = useState<{ scale: number; position: Point }>(() => ({
    scale: 1,
    position: { x: window.innerWidth / 2 - 60, y: window.innerHeight / 2 + 24 },
  }));
  const [pngSize, setPngSize] = useState({ width: 0, height: 0 });
  const pngExporterRef = useRef<(() => PngExportResult) | null>(null);
  const markBoardDirty = useCallback(() => {}, []);
  const history = useBoardHistory({ initialShapes, markBoardDirty });

  const registerPngExporter = useCallback((exporter: (() => PngExportResult) | null) => {
    pngExporterRef.current = exporter;
  }, []);

  const exportPng = () => {
    const result = pngExporterRef.current?.();
    if (result?.status !== 'ok') return;
    const image = new Image();
    image.onload = () => setPngSize({ width: image.width, height: image.height });
    image.src = result.dataUrl;
  };

  return (
    <div className="fixed inset-0 overflow-hidden">
      <div className="fixed left-3 top-3 z-50 flex flex-wrap items-center gap-2 rounded-xl bg-white/95 p-2 text-xs shadow-lg">
        <button type="button" onClick={() => setActiveTool('select')}>Select tool</button>
        <button type="button" onClick={() => setActiveTool('rectangle')}>Rectangle tool</button>
        <button type="button" onClick={history.undoHistory} disabled={!history.canUndo}>Undo</button>
        <button type="button" onClick={history.redoHistory} disabled={!history.canRedo}>Redo</button>
        <button type="button" onClick={exportPng}>Export PNG</button>
        <output data-testid="shape-count">{history.shapes.length}</output>
        <output data-testid="selection-count">{selectedIds.length}</output>
        <output data-testid="viewport">
          {viewport.scale.toFixed(3)}:{viewport.position.x.toFixed(1)}:{viewport.position.y.toFixed(1)}
        </output>
        <output data-testid="png-width">{pngSize.width}</output>
        <output data-testid="png-height">{pngSize.height}</output>
      </div>
      <CanvasBoard
        activeTool={activeTool}
        shapes={history.shapes}
        selectedIds={selectedIds}
        style={DEFAULT_BOARD_STYLE}
        t={messages.en}
        onShapesChange={history.commitShapes}
        onShapesPreview={history.previewShapes}
        onSelectionChange={setSelectedIds}
        scale={viewport.scale}
        position={viewport.position}
        onViewportChange={(next) => setViewport((current) => ({
          scale: next.scale ?? current.scale,
          position: next.position ?? current.position,
        }))}
        onToolChange={setActiveTool}
        readOnly={readOnly}
        onUndo={history.undoHistory}
        onRedo={history.redoHistory}
        onRegisterPngExporter={registerPngExporter}
        toolLocked={toolLocked}
        onToolLockChange={setToolLocked}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CanvasHarness />
  </StrictMode>,
);
