import { useMemo } from 'react';
import { showToast } from '@/lib/notifications';
import { useStudio } from './common';
import { deck, orderPages } from './pages';

// Keep page controls out of Konva's selection bounds and PNG exports.
export function FrameBadges({ open }: { open: (id: string) => void }) {
  const { shapes, renderedShapes, scale, position, readOnly, activeTool, save, translate: t } = useStudio();
  const ranks = useMemo(() => new Map(deck(shapes).map((frame, i) => [frame.id, i + 1])), [shapes]);
  if (readOnly || activeTool !== 'select') return null;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {renderedShapes.map((frame) => {
        if (frame.type !== 'frame' || frame.rotation || frame.locked) return null;
        const rank = ranks.get(frame.id);
        const width = Math.abs(frame.width) * scale;
        const top = position.y + Math.min(frame.y, frame.y + frame.height) * scale;
        const right = position.x + Math.max(frame.x, frame.x + frame.width) * scale;
        if (top < 30 || right < 0 || width < (rank ? 175 : 240)) return null;
        return (
          <button
            key={frame.id}
            type="button"
            className="pointer-events-auto absolute -translate-x-full -translate-y-full rounded-lg border border-[var(--line)] bg-[var(--panel-solid)] px-2 py-1 text-xs font-semibold text-[var(--ink)] shadow-sm"
            style={{ left: right, top: top - 4 }}
            title={rank ? t('编排幻灯片', 'Arrange slides') : t('加入演示', 'Add to deck')}
            onClick={() => {
              if (rank) return open(frame.id);
              if (save(orderPages(shapes, [...ranks.keys(), frame.id]))) {
                showToast(t('已加到演示末尾', 'Frame added to the end of the deck'), 'success');
              }
            }}
          >
            {rank
              ? t('第 ' + rank + ' 页 ↗', 'Slide ' + rank + ' ↗')
              : t('未加入 · ＋ 加入演示', 'Excluded · ＋ Add to deck')}
          </button>
        );
      })}
    </div>
  );
}
