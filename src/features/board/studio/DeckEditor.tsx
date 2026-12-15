import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Frame, Link2, MinusCircle, Pencil, Plus, RefreshCw, Unlink } from 'lucide-react';
import { getOrderedFrames } from '../frames';
import { FrameView } from './FrameView';
import { Field, Prompt, useStudio, value } from './common';
import { addPage, branchLines, copyPage, deck, detach, orderPages, pageFields, updatePage } from './pages';
import { children, topics } from './topics';

export function DeckEditor({
  exit,
  active,
  select,
  editTopic,
  preview,
  closePreview,
}: {
  exit: () => void;
  active?: string;
  select: (id: string) => void;
  editTopic: (root: string, id: string) => void;
  preview: boolean;
  closePreview: () => void;
}) {
  const { shapes, t: messages, translate: t, readOnly, save } = useStudio();
  const all = getOrderedFrames(shapes);
  const pages = deck(shapes);
  const page = pages.find((f) => f.id === active) ?? pages[0];
  const index = pages.indexOf(page);
  const ids = pages.map((f) => f.id);
  const included = new Set(ids);
  const linkedFrames = new Set(shapes.filter((s) => s.pageSlot !== undefined && s.sourceId).map((s) => s.frameId));
  const available = all.filter((f) => !included.has(f.id));
  const [popup, setPopup] = useState<'pick' | 'detach' | 'refresh' | 'edit' | 'new' | null>(
    !readOnly &&
      all.length &&
      (!all.some((f) => f.pageRank !== undefined) || (active && available.some((f) => f.id === active)))
      ? 'pick'
      : null,
  );
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  function afterMidpoint(event: React.DragEvent<HTMLButtonElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return window.matchMedia('(max-width: 720px)').matches
      ? event.clientX > box.left + box.width / 2
      : event.clientY > box.top + box.height / 2;
  }
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rail.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [page?.id, index]);
  const initial = all.length > 0 && !all.some((f) => f.pageRank !== undefined);
  const choices = initial ? all : available;
  const fields = page ? pageFields(shapes, page.id) : [];
  const title = fields.find((s) => s.pageSlot === 0);
  const source = shapes.find((s) => s.id === title?.sourceId);
  const linked = Boolean(title?.sourceId);
  const missing = fields.some((s) => s.sourceId && !shapes.some((n) => n.id === s.sourceId));
  const root = source?.topicRoot;
  const nodes = root ? topics(shapes, root) : [];
  const kids = source ? children(nodes, source.id) : [];
  const pending =
    !missing &&
    linked &&
    source &&
    (kids.length !== fields.length - 1 || kids.some((n, i) => fields[i + 1]?.sourceId !== n.id));
  const disabled = readOnly || page?.locked || fields.some((s) => s.locked);
  const close = () => setPopup(null);
  const pick = (
    <button onClick={() => setPopup('pick')}>
      <Frame />
      {t('加入画框', 'Add frames')} · {choices.length}
    </button>
  );
  const add = (
    <button className="wb-primary" onClick={() => setPopup('new')} title={t('新建 16:9 画框', 'New 16:9 frame')}>
      <Plus />
      {t('新建页', 'New slide')}
    </button>
  );
  function move(id: string, to: number) {
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || from === to || readOnly) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, id);
    if (save(orderPages(shapes, next), t('仅调整演示页序', 'Only the slide order changed'))) select(id);
  }
  return (
    <>
      <main className="wb-deck">
        <aside className="wb-rail wb-panel">
          <div>
            <strong>
              {t('幻灯片', 'Slides')} · {pages.length}
            </strong>
            {!readOnly && add}
          </div>
          <div className="wb-list" ref={rail}>
            {pages.map((f, i) => (
              <button
                key={f.id}
                aria-current={page.id === f.id ? 'page' : undefined}
                className="wb-thumb"
                data-insert={over?.id === f.id ? (over.after ? 'after' : 'before') : undefined}
                draggable={!readOnly}
                onClick={() => select(f.id)}
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-board-frame', f.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver({ id: f.id, after: afterMidpoint(e) });
                }}
                onDragLeave={() => setOver(null)}
                onDragEnd={() => setOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const id = e.dataTransfer.getData('application/x-board-frame');
                  const insert = i + Number(afterMidpoint(e));
                  move(id, insert - Number(ids.indexOf(id) < insert));
                }}
              >
                <Thumbnail shapes={shapes} t={messages} frame={f} />
                <span>
                  <b>{String(i + 1).padStart(2, '0')}</b>
                  <span>{f.title}</span>
                  {linkedFrames.has(f.id) && <Link2 />}
                </span>
              </button>
            ))}
          </div>
          {!readOnly && choices.length > 0 && pick}
        </aside>
        {page ? (
          <section className="wb-stage">
            <div className="wb-editor">
              <div className="wb-actions">
                <strong>{t('第 ' + (index + 1) + ' 页', 'Slide ' + (index + 1))}</strong>
                <small>16∶9</small>
                <span style={{ flex: 1 }} />
                {!disabled && linked && (
                  <button onClick={() => setPopup('detach')}>
                    <Unlink />
                    {t('解除关联', 'Detach')}
                  </button>
                )}
                {!disabled &&
                  (linked ? (
                    root &&
                    source && (
                      <button onClick={() => editTopic(root, source.id)}>
                        <Pencil />
                        {t('编辑源主题', 'Edit source')}
                      </button>
                    )
                  ) : (
                    <button onClick={() => setPopup('edit')}>
                      <Pencil />
                      {t('编辑画框', 'Edit frame')}
                    </button>
                  ))}
              </div>
              <FrameView shapes={shapes} t={messages} frame={page} />
            </div>
            {!readOnly && (
              <div className="wb-panel wb-page-tools">
                <button
                  aria-label={t('上移一页', 'Move slide up')}
                  disabled={index <= 0}
                  onClick={() => move(page.id, index - 1)}
                >
                  <ArrowUp />
                </button>
                <button
                  aria-label={t('下移一页', 'Move slide down')}
                  disabled={index >= ids.length - 1}
                  onClick={() => move(page.id, index + 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  onClick={() => {
                    const result = copyPage(shapes, page);
                    save(result.shapes);
                    select(result.id);
                  }}
                >
                  <Copy />
                  {t('复制为独立页', 'Duplicate independently')}
                </button>
                <button
                  onClick={() => {
                    const next = ids.filter((id) => id !== page.id);
                    if (
                      !save(
                        orderPages(shapes, next),
                        t('已移出演示，画框仍在画布上', 'Removed from deck. Frame kept on board.'),
                      )
                    )
                      return;
                    select(next[Math.min(index, next.length - 1)] ?? '');
                  }}
                >
                  <MinusCircle />
                  {t('移出演示', 'Remove from deck')}
                </button>
              </div>
            )}
            {missing ? (
              <small role="status">{t('源主题已移除，已保留最后文字。', 'Source removed. Last text retained.')}</small>
            ) : pending && !disabled ? (
              <button className="wb-soft" onClick={() => setPopup('refresh')}>
                <RefreshCw />
                {t('分支有变化，检查更新', 'Branch changed · Review')}
              </button>
            ) : (
              <small>
                {linked
                  ? t(
                      '已关联脑图 · 源文字会同步，页面顺序独立',
                      'Linked text updates automatically. Slide order is independent.',
                    )
                  : t('直接编辑会修改画布上的同一画框', 'Edits apply to the same frame on your board.')}
              </small>
            )}
          </section>
        ) : (
          <section className="wb-empty">
            <h2>{t('还没有演示页', 'No slides yet')}</h2>
            {!readOnly && (
              <>
                <p>{t('从画布选取画框，或新建一页。', 'Add frames from the board or create a slide.')}</p>
                <div className="wb-actions">
                  {choices.length > 0 && pick}
                  {add}
                </div>
              </>
            )}
          </section>
        )}
      </main>
      <small className="wb-hint">
        {t(
          '拖动缩略图调整页序，画框位置和文章章节保持原样。',
          'Drag thumbnails to reorder slides without moving frames or article sections.',
        )}
      </small>
      {popup === 'pick' && (
        <Prompt
          title={initial ? t('确认演示画框', 'Confirm slide selection') : t('从画布加入画框', 'Add frames from board')}
          close={initial ? exit : close}
          disabled={readOnly}
          accept={t('加入演示', 'Add to deck')}
          submit={(data) => {
            const checked = data
              .getAll('frame')
              .map(String)
              .filter((id) => choices.some((f) => f.id === id));
            if (!checked.length && !initial) return;
            save(orderPages(shapes, initial ? checked : ids.concat(checked)));
            select(checked.includes(active ?? '') ? active! : (checked[0] ?? ''));
            close();
          }}
        >
          <p>
            {initial
              ? t(
                  '沿用原画框顺序。确认后可独立调整页序。',
                  'Start with the board order. Confirm to save a separate slide order.',
                )
              : t('选中的画框会加到末尾。', 'Selected frames will be appended.')}
          </p>
          {choices.map((f) => (
            <label key={f.id}>
              <input
                type="checkbox"
                name="frame"
                value={f.id}
                defaultChecked={initial || !active || active === f.id || !choices.some((c) => c.id === active)}
              />
              {f.title}
            </label>
          ))}
        </Prompt>
      )}
      {popup === 'detach' && page && (
        <Prompt
          title={t('解除本页与脑图的关联？', 'Detach this slide?')}
          close={close}
          disabled={disabled}
          accept={t('解除关联', 'Detach')}
          submit={() => {
            save(detach(shapes, page.id), t('已解除本页关联，其他页面不变', 'Only this slide was detached'));
            close();
          }}
        >
          {t(
            '保留当前文字，之后可单独改写。本页和画布上的同一画框仍会同步。',
            'The current text stays editable on this frame. Changes to the map will no longer sync.',
          )}
        </Prompt>
      )}
      {popup === 'refresh' && page && (
        <Prompt
          title={t('检查分支变化', 'Review branch changes')}
          close={close}
          disabled={disabled || missing || kids.length > 3}
          accept={t('更新本页', 'Update slide')}
          submit={() => {
            const n = nodes.find((n) => n.id === source?.id);
            if (n) save(updatePage(shapes, page, branchLines([n, ...kids])));
            close();
          }}
        >
          <strong>{t('当前页', 'Current slide')}</strong>
          <p>
            {fields
              .slice(1)
              .map((n) => n.text)
              .join(' · ') || '—'}
          </p>
          <strong>{t('更新后', 'After update')}</strong>
          <p>{kids.map((n) => n.text).join(' · ') || '—'}</p>
          {kids.length > 3 && <p>{t('超过三条，请先拆分分支。', 'Split this branch into groups of three first.')}</p>}
        </Prompt>
      )}
      {(popup === 'new' || (popup === 'edit' && page)) && (
        <Prompt
          key={popup + page?.id}
          title={popup === 'new' ? t('新建 16:9 画框', 'New 16:9 frame') : t('编辑画框', 'Edit frame')}
          close={close}
          disabled={popup === 'new' ? readOnly : disabled || linked}
          accept={t('保存', 'Save')}
          submit={(data) => {
            const lines = [0, 1, 2, 3].map((i) => ({ text: value(data, String(i)) })).filter((l) => l.text);
            if (!value(data, '0')) return;
            if (popup === 'new') {
              const result = addPage(shapes, lines, index + 1);
              save(result.shapes);
              select(result.id);
            } else if (!fields.length)
              save(shapes.map((s) => (s.id === page.id ? { ...page, title: lines[0].text } : s)));
            else save(updatePage(shapes, page, lines));
            close();
          }}
        >
          <Field name="0" label={t('页面标题', 'Slide title')} value={popup === 'new' ? '' : page.title} required />
          {popup === 'new' || fields.length ? (
            [1, 2, 3].map((i) => (
              <Field
                key={i}
                label={t('要点 ', 'Point ') + i}
                name={String(i)}
                value={popup === 'new' ? '' : fields.find((n) => n.pageSlot === i)?.text}
              />
            ))
          ) : (
            <p>{t('原画框内容可在画布上直接编辑。', 'Edit the contents of this frame on the canvas.')}</p>
          )}
        </Prompt>
      )}
      {preview && page && (
        <Prompt title={t('导出预览', 'Export preview')} close={closePreview}>
          <p>{t('预览裁切范围和页序，不生成文件。', 'Preview only. No file will be created.')}</p>
          <b>PDF · {pages.length}</b>
          <p>{pages.map((f, i) => i + 1 + ' ' + f.title).join(' → ')}</p>
          <b>PNG · {index + 1}</b>
          <FrameView shapes={shapes} t={messages} frame={page} />
        </Prompt>
      )}
    </>
  );
}

// Keep the rail usable on boards with hundreds of frames. Each mounted
// Konva stage owns a backing canvas and image resources.
function Thumbnail(props: React.ComponentProps<typeof FrameView>) {
  const holder = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: holder.current?.closest('.wb-list'),
      rootMargin: '240px',
    });
    observer.observe(holder.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={holder} style={{ aspectRatio: '16/9', background: props.frame.fill }}>
      {visible && <FrameView {...props} />}
    </div>
  );
}
