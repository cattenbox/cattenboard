import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useState } from 'react';
import { FrameView } from '../studio/FrameView';
import { Layer } from '@/components/DocumentDialog';
import type { BoardShape } from '@/types';
import type { Messages } from '@/i18n';
import '../studio/studio.css';
import { deck } from '../studio/pages';

export function PresentationOverlay({
  start,
  onExit,
  shapes,
  t,
}: {
  start?: string;
  onExit: () => void;
  shapes: BoardShape[];
  t: Messages;
}) {
  const pages = deck(shapes);
  const [id, setId] = useState(start);
  const index = Math.max(
    0,
    pages.findIndex((f) => f.id === id),
  );
  const go = (delta: number) => setId(pages[Math.max(0, Math.min(pages.length - 1, index + delta))]?.id);
  return (
    <Layer
      close={onExit}
      label={t.presentFrames}
      keys={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('select') || (e.key === ' ' && target.closest('button'))) return;
        if (['ArrowRight', 'PageDown', ' '].includes(e.key)) {
          e.preventDefault();
          go(1);
        }
        if (['ArrowLeft', 'PageUp'].includes(e.key)) {
          e.preventDefault();
          go(-1);
        }
      }}
    >
      <section className="wb-play">
        {pages.length ? <FrameView t={t} shapes={shapes} frame={pages[index]} /> : <p>{t.noFramesToPresent}</p>}
        <div className="wb-panel">
          <button disabled={index === 0} aria-label={t.prevFrame} onClick={() => go(-1)}>
            <ChevronLeft />
          </button>
          <select aria-label={t.jumpSlide} value={pages[index]?.id ?? ''} onChange={(e) => setId(e.target.value)}>
            {pages.map((f, i) => (
              <option key={f.id} value={f.id}>
                {i + 1} / {pages.length}　{f.title}
              </option>
            ))}
          </select>
          <button disabled={index >= pages.length - 1} aria-label={t.nextFrame} onClick={() => go(1)}>
            <ChevronRight />
          </button>
          <button onClick={onExit}>
            <X />
            {t.exitPresentation}
          </button>
        </div>
      </section>
    </Layer>
  );
}
