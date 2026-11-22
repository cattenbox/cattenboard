import { memo, useCallback, useId, useMemo, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { createMinimapLayout, minimapToWorld, worldToMinimap } from './minimapGeometry';
import type { MinimapItem, MinimapLayout, MinimapPoint, MinimapRect } from './minimapGeometry';

export type { MinimapItem, MinimapRect } from './minimapGeometry';

export type CanvasMinimapProps = {
  items: readonly MinimapItem[];
  viewport: MinimapRect;
  onNavigate: (center: MinimapPoint) => void;
  label: string;
  navigationHint: string;
  className?: string;
};

type ProjectedRect = MinimapRect & {
  start: MinimapPoint;
  end: MinimapPoint;
};

const KEYBOARD_PAN_FRACTION = 0.25;

function projectRect(rect: MinimapRect, layout: MinimapLayout): ProjectedRect {
  const start = worldToMinimap(rect, layout);
  const end = worldToMinimap({ x: rect.x + rect.width, y: rect.y + rect.height }, layout);
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
    start,
    end,
  };
}

/** A controlled, read-only preview; navigation remains available on read-only boards. */
export const CanvasMinimap = memo(function CanvasMinimap({
  items,
  viewport,
  onNavigate,
  label,
  navigationHint,
  className,
}: CanvasMinimapProps) {
  const hintId = useId();
  const activePointerId = useRef<number | null>(null);
  const layout = useMemo(() => createMinimapLayout(items, viewport), [items, viewport]);
  const projectedItems = useMemo(
    () => items.map((item) => ({ item, projected: projectRect(item, layout) })),
    [items, layout],
  );
  const projectedViewport = useMemo(() => projectRect(viewport, layout), [viewport, layout]);

  const navigateAtClientPoint = useCallback(
    (svg: SVGSVGElement, clientX: number, clientY: number) => {
      const bounds = svg.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const point = {
        x: ((clientX - bounds.left) / bounds.width) * layout.width,
        y: ((clientY - bounds.top) / bounds.height) * layout.height,
      };
      onNavigate(minimapToWorld(point, layout));
    },
    [layout, onNavigate],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (event.button !== 0 || activePointerId.current !== null) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      activePointerId.current = event.pointerId;
      navigateAtClientPoint(event.currentTarget, event.clientX, event.clientY);
    },
    [navigateAtClientPoint],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (activePointerId.current !== event.pointerId) return;
      event.preventDefault();
      navigateAtClientPoint(event.currentTarget, event.clientX, event.clientY);
    },
    [navigateAtClientPoint],
  );

  const finishPointerNavigation = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    activePointerId.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<SVGSVGElement>) => {
      const stepX = (Math.abs(viewport.width) || layout.bounds.width || 1) * KEYBOARD_PAN_FRACTION;
      const stepY = (Math.abs(viewport.height) || layout.bounds.height || 1) * KEYBOARD_PAN_FRACTION;
      let deltaX = 0;
      let deltaY = 0;

      switch (event.key) {
        case 'ArrowLeft':
          deltaX = -stepX;
          break;
        case 'ArrowRight':
          deltaX = stepX;
          break;
        case 'ArrowUp':
          deltaY = -stepY;
          break;
        case 'ArrowDown':
          deltaY = stepY;
          break;
        default:
          return;
      }

      event.preventDefault();
      onNavigate({
        x: viewport.x + viewport.width / 2 + deltaX,
        y: viewport.y + viewport.height / 2 + deltaY,
      });
    },
    [layout.bounds.width, layout.bounds.height, onNavigate, viewport],
  );

  const viewportWidth = Math.max(4, projectedViewport.width);
  const viewportHeight = Math.max(4, projectedViewport.height);
  const panelClassName = [
    'w-[180px] max-w-full overflow-hidden rounded-xl border border-slate-200/80 bg-white/95 shadow-lg shadow-slate-950/5 backdrop-blur-sm',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={panelClassName}>
      <div className="border-b border-slate-200/70 px-2.5 py-2 text-[11px] font-medium tracking-wide text-slate-600">
        {label}
      </div>
      <svg
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        preserveAspectRatio="xMidYMid meet"
        role="group"
        aria-label={label}
        aria-describedby={hintId}
        tabIndex={0}
        className="block h-auto w-full cursor-grab touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerNavigation}
        onPointerCancel={finishPointerNavigation}
        onLostPointerCapture={(event) => {
          if (activePointerId.current === event.pointerId) activePointerId.current = null;
        }}
        onKeyDown={handleKeyDown}
      >
        <title>{label}</title>
        <rect width={layout.width} height={layout.height} fill="#f8fafc" />
        <g aria-hidden="true" pointerEvents="none">
          {projectedItems.map(({ item, projected }) => {
            if (item.kind === 'line') {
              const isPoint = projected.start.x === projected.end.x && projected.start.y === projected.end.y;
              return (
                <line
                  key={item.id}
                  x1={projected.start.x}
                  y1={projected.start.y}
                  x2={projected.end.x + (isPoint ? 2 : 0)}
                  y2={projected.end.y}
                  stroke={item.color}
                  strokeWidth={2}
                  strokeLinecap="round"
                  opacity={0.85}
                />
              );
            }

            const width = Math.max(2, projected.width);
            const height = Math.max(2, projected.height);
            return (
              <rect
                key={item.id}
                x={projected.x - (width - projected.width) / 2}
                y={projected.y - (height - projected.height) / 2}
                width={width}
                height={height}
                rx={Math.min(1.5, width / 2, height / 2)}
                fill={item.color}
                fillOpacity={0.68}
                stroke={item.color}
                strokeWidth={0.75}
              />
            );
          })}
          <rect
            x={projectedViewport.x - (viewportWidth - projectedViewport.width) / 2}
            y={projectedViewport.y - (viewportHeight - projectedViewport.height) / 2}
            width={viewportWidth}
            height={viewportHeight}
            rx={2}
            fill="#3b82f6"
            fillOpacity={0.12}
            stroke="#2563eb"
            strokeWidth={1.5}
          />
        </g>
      </svg>
      <p id={hintId} className="border-t border-slate-200/70 px-2.5 py-1.5 text-[10px] leading-relaxed text-slate-500">
        {navigationHint}
      </p>
    </div>
  );
});
