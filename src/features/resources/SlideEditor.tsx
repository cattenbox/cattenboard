import { useRef, useState, useEffect } from 'react';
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

function Face({
  page,
  index,
  theme,
  edit,
}: {
  page: Slide;
  index: number;
  theme: SlideDeck['theme'];
  edit?: { patch: (value: Partial<Slide>, key: string) => void; t: Translate };
}) {
  const lines = page.body.split('\n');
  return (
    <div className={'res-slide ' + theme + ' ' + page.layout}>
      <div className="res-sheet">
        <strong>
          {edit ? (
            <textarea
              aria-label={edit.t('标题', 'Title')}
              placeholder={edit.t('标题', 'Title')}
              rows={1}
              maxLength={2000}
              value={page.title}
              onChange={(e) => edit.patch({ title: e.target.value }, 'title')}
            />
          ) : (
            page.title
          )}
        </strong>
        {edit ? (
          <div>
            <textarea
              aria-label={edit.t('正文', 'Body')}
              placeholder={
                page.layout === 'bullets'
                  ? edit.t('一行一个要点', 'One point per line')
                  : edit.t('正文', 'Body')
              }
              rows={page.layout === 'cover' ? 2 : 5}
              maxLength={12000}
              value={page.body}
              onChange={(e) => edit.patch({ body: e.target.value }, 'body')}
            />
          </div>
        ) : page.layout === 'bullets' ? (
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
  const thumbnails = useRef<HTMLElement>(null);
  useEffect(() => {
    thumbnails.current
      ?.querySelector('[aria-current=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [page.id, index]);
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
      <div className="wb-panel res-tools res-slide-tools">
        {!readOnly && (
          <>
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
        <button className="wb-soft" disabled={!visible.length} onClick={start}>
          <Play />
          {t('从当前页播放', 'Present here')}
        </button>
        <button
          className="wb-primary"
          disabled={!visible.length}
          onClick={() => {
            setId(visible[0].id);
            setPlaying(true);
          }}
        >
          <Play />
          {t('从头播放', 'Play from start')}
        </button>
      </div>
      <div className="res-deck">
        <aside className="wb-panel res-filmstrip">
          <strong>
            {t('页面', 'Pages')} · {pages.length}
          </strong>
          <nav ref={thumbnails} className="res-pages" aria-label={t('页序', 'Slide order')}>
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
          {!readOnly && (
            <button className="wb-soft" disabled={pages.length >= 300} onClick={() => add(false)}>
              <Plus />
              {t('新建页', 'Add slide')}
            </button>
          )}
        </aside>
        <div className="res-page-work">
          <section className="res-stage">
            <Face
              key={page.id}
              theme={theme}
              page={page}
              index={index}
              edit={readOnly ? undefined : { patch, t }}
            />
          </section>
          {!readOnly && (
            <label className="wb-panel res-notes">
              <span>
                {t('演讲备注 · 播放时隐藏', 'Speaker notes · hidden during presentation')}
                <small>
                  {index + 1} / {pages.length} {page.hidden && t(' · 已跳过', ' · Skipped')}
                </small>
              </span>
              <textarea
                key={page.id}
                rows={2}
                maxLength={12000}
                value={page.notes}
                placeholder={t('为本页添加演讲备注…', 'Add speaker notes…')}
                onChange={(e) => patch({ notes: e.target.value }, 'notes')}
              />
            </label>
          )}
        </div>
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
