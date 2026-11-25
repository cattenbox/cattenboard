import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useCallback, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import type { Point } from '@/types';
import { getFitViewport } from '../canvasGeometry';
import type { FrameShape } from '../frames';

export type PresentationOverlayProps = {
  frames: FrameShape[];
  activeIndex: number;
  currentScale: number;
  currentPosition: Point;
  t: Messages;
  onIndexChange: (index: number) => void;
  onViewportChange: (viewport: { scale: number; position: Point }) => void;
  onExit: () => void;
};

export function PresentationOverlay({
  frames,
  activeIndex,
  currentScale,
  currentPosition,
  t,
  onIndexChange,
  onViewportChange,
  onExit,
}: PresentationOverlayProps) {
  const animRef = useRef<number | null>(null);
  const currentViewportRef = useRef({ scale: currentScale, position: currentPosition });
  currentViewportRef.current = { scale: currentScale, position: currentPosition };

  const focusFrame = useCallback(
    (frame: FrameShape | undefined) => {
      if (!frame) return;
      const target = getFitViewport([frame], { width: window.innerWidth, height: window.innerHeight - 80 });
      if (!target) return;

      if (animRef.current !== null) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }

      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) {
        onViewportChange(target);
        return;
      }

      const start = currentViewportRef.current;
      const startTime = performance.now();
      const durationMs = 340;

      const step = (now: number) => {
        const progress = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        onViewportChange({
          scale: start.scale + (target.scale - start.scale) * eased,
          position: {
            x: start.position.x + (target.position.x - start.position.x) * eased,
            y: start.position.y + (target.position.y - start.position.y) * eased,
          },
        });
        if (progress < 1) {
          animRef.current = requestAnimationFrame(step);
        } else {
          animRef.current = null;
        }
      };

      animRef.current = requestAnimationFrame(step);
    },
    [onViewportChange],
  );

  useEffect(() => {
    focusFrame(frames[activeIndex]);
    return () => {
      if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    };
  }, [activeIndex, focusFrame, frames]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onExit();
        return;
      }
      if (event.key === 'ArrowRight' || event.key === ' ' || event.key === 'PageDown') {
        event.preventDefault();
        onIndexChange(Math.min(frames.length - 1, activeIndex + 1));
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        onIndexChange(Math.max(0, activeIndex - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, frames.length, onExit, onIndexChange]);

  if (frames.length === 0) return null;
  const activeFrame = frames[activeIndex] ?? frames[0];

  return (
    <div
      role="region"
      aria-label={t.presentFrames}
      className="fixed bottom-5 left-1/2 z-[120] flex -translate-x-1/2 items-center gap-2 rounded-2xl px-3 py-2 glass-panel"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t.prevFrame}
        disabled={activeIndex <= 0}
        onClick={() => onIndexChange(Math.max(0, activeIndex - 1))}
      >
        <ChevronLeft size={16} />
      </Button>

      <select
        aria-label={t.presentFrames}
        value={activeIndex}
        onChange={(e) => onIndexChange(Number(e.target.value))}
        className="h-8 max-w-[220px] rounded-lg border border-slate-200/70 bg-transparent px-2 text-xs font-bold text-slate-800 outline-none dark:border-slate-700 dark:text-slate-100"
      >
        {frames.map((frame, index) => (
          <option key={frame.id} value={index}>
            {index + 1}/{frames.length} · {frame.title || `${t.frameDefaultTitle} ${index + 1}`}
          </option>
        ))}
      </select>

      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t.nextFrame}
        disabled={activeIndex >= frames.length - 1}
        onClick={() => onIndexChange(Math.min(frames.length - 1, activeIndex + 1))}
      >
        <ChevronRight size={16} />
      </Button>

      <div className="h-4 w-px bg-slate-200 dark:bg-slate-700" />

      <span className="hidden text-xs font-semibold text-slate-500 sm:inline">{activeFrame?.title}</span>

      <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2.5 text-xs" onClick={onExit}>
        <X size={13} />
        {t.exitPresentation}
      </Button>
    </div>
  );
}
