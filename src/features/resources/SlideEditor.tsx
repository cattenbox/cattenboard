import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Slide, SlideDeck } from '../../../shared/resources';
import { Layer } from '@/components/DocumentDialog';
import type { Translate } from './ResourcePanel';
import { blankSlide, copySlide, moveSlide } from './slides';

function Face({ page, index, theme }: { page: Slide; index: number; theme: SlideDeck['theme'] }) {
  const lines = page.body.split('\n');
  return (
    <div className={'res-slide ' + theme + ' ' + page.layout}>
      <div className="res-sheet">
        <strong>{page.title}</strong>
        {page.layout === 'bullets' ? (
          <ul>
            {lines.filter(Boolean).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        ) : (
          <div>{page.body}</div>
        )}
      </div>
      <span>{String(index + 1).padStart(2, '0')}</span>
    </div>
  );
}

export function SlideEditor({
  value,
  change,
  readOnly,
  t,
}: {
  value: SlideDeck;
  change: (v: SlideDeck, key?: string) => void;
  readOnly: boolean;
  t: Translate;
}) {
  const { pages, theme } = value;
  const [id, setId] = useState(pages[0].id);
  const [playing, setPlaying] = useState(false);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const visible = pages.filter((p) => !p.hidden);
  const index = Math.max(
    0,
    pages.findIndex((p) => p.id === id),
  );
  const page = pages[index];
  const current = Math.max(0, visible.indexOf(page));
  function patch(data: Partial<Slide>, key = '') {
    change(
      { ...value, pages: pages.map((p) => (p === page ? { ...page, ...data } : p)) },
      key ? key + page.id : '',
    );
  }
  function add(copy: boolean) {
    const next = copy
      ? copySlide(value, index)
      : { ...value, pages: [...pages.slice(0, index + 1), blankSlide(), ...pages.slice(index + 1)] };
    change(next);
    setId(next.pages[index + 1].id);
  }
  function go(delta: number) {
    const next = visible[current + delta];
    if (next) setId(next.id);
  }
  function start() {
    if (!visible.length) return;
    if (page.hidden) setId((visible.find((p) => pages.indexOf(p) > index) ?? visible[0]).id);
    setPlaying(true);
  }
  return (
    <>
      <div className="wb-panel res-tools">
        {!readOnly && (
          <>
            <button className="wb-soft" disabled={pages.length >= 300} onClick={() => add(false)}>
              <Plus />
              {t('新建页', 'Add slide')}
            </button>
            <button
              aria-label={t('复制为独立页', 'Duplicate slide')}
              disabled={pages.length >= 300}
              onClick={() => add(true)}
            >
              <Copy />
            </button>
            <button
              aria-label={t('上移', 'Move up')}
              disabled={index === 0}
              onClick={() => change(moveSlide(value, index, index - 1))}
            >
              <ArrowUp />
            </button>
            <button
              aria-label={t('下移', 'Move down')}
              disabled={index === pages.length - 1}
              onClick={() => change(moveSlide(value, index, index + 1))}
            >
              <ArrowDown />
            </button>
            <button onClick={() => patch({ hidden: !page.hidden })}>
              {page.hidden ? <Eye /> : <EyeOff />}
              {page.hidden ? t('加入播放', 'Include') : t('跳过本页', 'Skip slide')}
            </button>
            <button
              aria-label={t('删除页', 'Delete slide')}
              disabled={pages.length === 1}
              onClick={() => {
                setId((pages[index + 1] ?? pages[index - 1]).id);
                change({ ...value, pages: pages.filter((p) => p !== page) });
              }}
            >
              <Trash2 />
            </button>
            <select
              aria-label={t('版式', 'Layout')}
              value={page.layout}
              onChange={(e) => patch({ layout: e.target.value as Slide['layout'] })}
            >
              <option value="cover">{t('封面', 'Cover')}</option>
              <option value="bullets">{t('要点', 'Bullets')}</option>
              <option value="split">{t('双栏', 'Split')}</option>
            </select>
            <select
              aria-label={t('整套主题', 'Deck theme')}
              value={theme}
              onChange={(e) => change({ ...value, theme: e.target.value as SlideDeck['theme'] })}
            >
              <option value="ink">{t('墨蓝', 'Ink')}</option>
              <option value="paper">{t('暖纸', 'Paper')}</option>
              <option value="ocean">{t('海洋', 'Ocean')}</option>
            </select>
          </>
        )}
        <button className="wb-primary" disabled={!visible.length} onClick={start}>
          <Play />
          {t('从当前页播放', 'Present here')}
        </button>
      </div>
      <div className="res-deck">
        <nav className="wb-panel res-pages" aria-label={t('页序', 'Slide order')}>
          {pages.map((p, i) => (
            <button
              key={p.id}
              draggable={!readOnly}
              onDragStart={(e) => e.dataTransfer.setData('application/x-slide', p.id)}
              onDragOver={(e) => {
                if (!readOnly) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = pages.findIndex((s) => s.id === e.dataTransfer.getData('application/x-slide'));
                if (!readOnly && from !== -1) {
                  change(moveSlide(value, from, i));
                  setId(pages[from].id);
                }
              }}
              aria-current={page === p}
              onClick={() => setId(p.id)}
            >
              <span>
                {i + 1}
                {p.hidden && <EyeOff />}
              </span>
              <Face theme={theme} page={p} index={i} />
            </button>
          ))}
        </nav>
        <section className="res-stage">
          <Face theme={theme} page={page} index={index} />
        </section>
        {!readOnly && (
          <aside className="wb-panel res-fields">
            <strong>
              {index + 1} / {pages.length} {page.hidden && t(' · 已跳过', ' · Skipped')}
            </strong>
            <label>
              {t('标题', 'Title')}
              <textarea
                className="res-input"
                rows={2}
                maxLength={2000}
                value={page.title}
                onChange={(e) => patch({ title: e.target.value }, 'title')}
              />
            </label>
            <label>
              {t('正文', 'Body')}
              <textarea
                className="res-input"
                rows={7}
                maxLength={12000}
                value={page.body}
                placeholder={page.layout === 'bullets' ? t('一行一个要点', 'One point per line') : ''}
                onChange={(e) => patch({ body: e.target.value }, 'body')}
              />
            </label>
            <label>
              {t('演讲备注 · 播放时隐藏', 'Notes · hidden in presentation')}
              <textarea
                className="res-input"
                rows={4}
                maxLength={12000}
                value={page.notes}
                onChange={(e) => patch({ notes: e.target.value }, 'notes')}
              />
            </label>
          </aside>
        )}
      </div>
      {playing && visible.length > 0 && (
        <Layer
          label={t('演示', 'Presentation')}
          close={() => setPlaying(false)}
          keys={(e) => {
            if (e.key === ' ' && (e.target as HTMLElement).closest('button')) return;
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
          <div
            className="res-play"
            onTouchStart={(e) => {
              const pt = e.touches[0];
              swipe.current = e.touches.length === 1 ? { x: pt.clientX, y: pt.clientY } : null;
            }}
            onTouchEnd={(e) => {
              const start = swipe.current;
              swipe.current = null;
              if (!start) return;
              const pt = e.changedTouches[0],
                dx = pt.clientX - start.x;
              if (Math.abs(dx) > Math.max(48, Math.abs(pt.clientY - start.y) * 2)) go(dx < 0 ? 1 : -1);
            }}
          >
            <Face page={visible[current]} index={current} theme={theme} />
            <nav className="wb-panel">
              <button disabled={!current} onClick={() => setId(visible[0].id)}>
                {t('首页', 'First')}
              </button>
              <button aria-label={t('上一页', 'Previous')} disabled={!current} onClick={() => go(-1)}>
                <ChevronLeft />
              </button>
              {current + 1} / {visible.length}
              <button
                aria-label={t('下一页', 'Next')}
                disabled={current === visible.length - 1}
                onClick={() => go(1)}
              >
                <ChevronRight />
              </button>
              <button aria-label={t('退出播放', 'Exit presentation')} onClick={() => setPlaying(false)}>
                <X />
              </button>
            </nav>
          </div>
        </Layer>
      )}
    </>
  );
}
