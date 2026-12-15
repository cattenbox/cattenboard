import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, CornerDownLeft, Link2, ListTree, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { Field, Prompt, useStudio, value } from './common';
import { edges, fills } from './pages';
import {
  addTopic,
  affectedPages,
  branch,
  children,
  layout,
  moveTopic,
  removeBranch,
  topics,
  type Topic,
} from './topics';

export function MapEditor({
  root,
  focus,
  select,
  folded,
  fold,
  bindKeys,
}: {
  root: string;
  focus: string;
  select: (id: string) => void;
  folded: Set<string>;
  fold: (s: Set<string>) => void;
  bindKeys: React.MutableRefObject<((e: KeyboardEvent) => void) | null>;
}) {
  const { shapes, translate: t, readOnly, save } = useStudio();
  const [popup, setPopup] = useState<'child' | 'sibling' | 'rename' | 'delete' | 'loop' | null>(null);
  const [zoom, setZoom] = useState(1);
  const [target, setTarget] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  // Only an explicit node activation opts into the one-shot Tab shortcut.
  // Arriving by keyboard or returning from a dialog leaves Tab for navigation.
  const tabChild = useRef<string | null>(null);
  const nodes = topics(shapes, root);
  const current = nodes.find((n) => n.id === focus) ?? nodes.find((n) => n.id === root);
  const graph = layout(nodes, root, folded);
  const boxes = new Map(graph.boxes.map((b) => [b.n.id, b]));
  const parent = nodes.find((n) => n.id === current?.topicParent);
  const peers = parent ? children(nodes, parent.id) : [];
  const index = current ? peers.indexOf(current) : -1;
  const disabled = readOnly || nodes.some((n) => n.locked);
  const close = () => setPopup(null);
  // If a peer removed the edited topic, never apply its form to the fallback root.
  useEffect(() => {
    if (current?.id !== focus) setPopup(null);
  }, [current?.id, focus]);
  const expand = (id: string) => {
    const next = new Set(folded);
    next.delete(id);
    fold(next);
  };
  const toggle = (id: string) => {
    select(id);
    const next = new Set(folded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    fold(next);
  };
  const canEdit = (n: Topic) => !disabled && !shapes.some((s) => s.id === n.sourceId && s.locked);
  function move(n: Topic, p: Topic, i?: number) {
    if (disabled) return;
    const next = moveTopic(shapes, n, p, i);
    if (next === shapes) {
      setPopup('loop');
      return;
    }
    save(next);
    select(n.id);
    expand(p.id);
  }
  useEffect(() => {
    const button = scroll.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!popup) button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [focus, zoom, folded, popup]);
  useEffect(() => {
    bindKeys.current = (e) => {
      if (!current || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const key = e.key;
      const target = e.target as HTMLElement;
      if (!target.closest('[data-node]')) return;
      const dest =
        key === 'ArrowLeft'
          ? parent
          : key === 'ArrowRight'
            ? children(nodes, current.id)[0]
            : key === 'ArrowUp'
              ? peers[index - 1]
              : key === 'ArrowDown'
                ? peers[index + 1]
                : null;
      if (dest) {
        e.preventDefault();
        expand(current.id);
        select(dest.id);
        return;
      }
      if (disabled) return;
      if (key === 'Insert' || (key === 'Tab' && tabChild.current === current.id)) {
        tabChild.current = null;
        e.preventDefault();
        setPopup('child');
      }
      if (key === 'Enter' && parent) {
        e.preventDefault();
        setPopup('sibling');
      }
      if (['Delete', 'Backspace'].includes(key) && current.id !== root) {
        e.preventDefault();
        setPopup('delete');
      }
      if (key === 'F2' && canEdit(current)) {
        e.preventDefault();
        setPopup('rename');
      }
    };
    return () => {
      bindKeys.current = null;
    };
  });
  if (!current)
    return (
      <section className="wb-empty">
        {t('脑图已移除，可撤销或返回画布。', 'Map removed. Undo or return to canvas.')}
      </section>
    );
  const cur = current;
  const deleting = popup === 'delete' ? branch(nodes, cur.id) : new Set<string>();
  const impact = affectedPages(shapes, deleting).size;
  const sourceMissing = cur.sourceId && !shapes.some((s) => s.id === cur.sourceId);
  return (
    <>
      <div className="wb-map" ref={scroll}>
        <div style={{ width: graph.width * zoom, height: graph.height * zoom, margin: 'auto' }}>
          <div
            style={{
              position: 'relative',
              width: graph.width,
              height: graph.height,
              transform: 'scale(' + zoom + ')',
              transformOrigin: '0 0',
            }}
          >
            <svg width={graph.width} height={graph.height} aria-hidden="true">
              {graph.boxes.map(({ n, x, y, c }) => {
                const p = n.topicParent && boxes.get(n.topicParent);
                return p ? (
                  <path
                    key={n.id}
                    d={
                      'M' +
                      (p.x + 216) +
                      ' ' +
                      p.y +
                      ' C' +
                      (p.x + 262) +
                      ' ' +
                      p.y +
                      ' ' +
                      (x - 42) +
                      ' ' +
                      y +
                      ' ' +
                      x +
                      ' ' +
                      y
                    }
                    fill="none"
                    stroke={edges[c]}
                    strokeWidth="2.5"
                  />
                ) : null;
              })}
            </svg>
            {graph.boxes.map(({ n, x, y, c }) => {
              const count = children(nodes, n.id).length;
              return (
                <div key={n.id} className="wb-branch" style={{ left: x, top: y - 30 }}>
                  <button
                    data-node={n.id}
                    tabIndex={n.id === cur.id ? 0 : -1}
                    onBlur={() => {
                      if (tabChild.current === n.id) tabChild.current = null;
                    }}
                    draggable={!disabled && n.id !== root}
                    title={n.text}
                    aria-pressed={n.id === cur.id}
                    style={{
                      background: n.id === root ? '#1f3458' : n.topicParent === root ? fills[c] : '#fff',
                      color: n.id === root ? 'white' : '#193356',
                      borderColor: n.id === root ? '#1f3458' : edges[c],
                    }}
                    className={target === n.id ? 'wb-drop' : ''}
                    onClick={() => {
                      tabChild.current = n.id;
                      select(n.id);
                    }}
                    onDoubleClick={() => {
                      select(n.id);
                      if (canEdit(n)) setPopup('rename');
                    }}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-board-topic', n.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setTarget(n.id);
                    }}
                    onDragLeave={() => setTarget('')}
                    onDragEnd={() => setTarget('')}
                    onDrop={(e) => {
                      e.preventDefault();
                      setTarget('');
                      const src = nodes.find((a) => a.id === e.dataTransfer.getData('application/x-board-topic'));
                      if (src) move(src, n);
                    }}
                  >
                    {n.sourceId && <Link2 size={15} />}
                    <span>{n.text}</span>
                  </button>
                  {count > 0 && (
                    <button
                      className="wb-fold"
                      tabIndex={-1}
                      aria-label={folded.has(n.id) ? t('展开', 'Expand') : t('折叠', 'Collapse')}
                      onClick={() => toggle(n.id)}
                    >
                      {folded.has(n.id) ? '+' + count : '−'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <footer className="wb-controls">
        <div className="wb-panel">
          {!disabled && (
            <>
              <button
                aria-label={t('同级上移', 'Move topic up')}
                disabled={!parent || index <= 0}
                onClick={() => parent && move(cur, parent, index - 1)}
              >
                <ArrowUp />
              </button>
              <button
                aria-label={t('同级下移', 'Move topic down')}
                disabled={!parent || index >= peers.length - 1}
                onClick={() => parent && move(cur, parent, index + 1)}
              >
                <ArrowDown />
              </button>
              <button disabled={!canEdit(cur)} onClick={() => setPopup('rename')}>
                <Pencil />
                {t('改名', 'Rename')}
              </button>
              <button onClick={() => setPopup('child')}>
                <Plus />
                {t('子主题', 'Child')}
              </button>
              <button disabled={!parent} onClick={() => setPopup('sibling')}>
                <CornerDownLeft />
                {t('同级', 'Sibling')}
              </button>
            </>
          )}
          <button disabled={!children(nodes, cur.id).length} onClick={() => toggle(cur.id)}>
            <ListTree />
            {folded.has(cur.id) ? t('展开', 'Expand') : t('折叠', 'Collapse')}
          </button>
          {!disabled && (
            <button
              aria-label={t('删除分支', 'Delete branch')}
              disabled={cur.id === root}
              onClick={() => setPopup('delete')}
            >
              <Trash2 />
            </button>
          )}
        </div>
        <small>
          {sourceMissing
            ? t('源对象已删除，保留最后文字', 'Source removed. Last text retained.')
            : t(
                '点击主题后按 Tab 或用 Insert 添加子主题 · Enter 同级 · 拖动换父级',
                'Insert or click then Tab for child · Enter for sibling · Drag to reparent',
              )}
        </small>
        <div className="wb-panel">
          <button aria-label={t('缩小', 'Zoom out')} onClick={() => setZoom(Math.max(0.25, zoom / 1.2))}>
            <Minus />
          </button>
          <button
            title={t('适应画面', 'Fit view')}
            onClick={() => {
              const el = scroll.current;
              if (el) setZoom(Math.max(0.1, Math.min(1, el.clientWidth / graph.width, el.clientHeight / graph.height)));
            }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button aria-label={t('放大', 'Zoom in')} onClick={() => setZoom(Math.min(3, zoom * 1.2))}>
            <Plus />
          </button>
        </div>
      </footer>
      {popup === 'loop' && (
        <Prompt title={t('不能移到自己或后代节点下', 'Cannot move a topic into its own branch')} close={close}>
          {t('请换一个父主题。', 'Choose a different parent.')}
        </Prompt>
      )}
      {popup === 'delete' && (
        <Prompt
          title={t('删除分支？', 'Delete branch?')}
          accept={t('删除分支', 'Delete branch')}
          disabled={disabled || cur.id === root}
          close={close}
          submit={() => {
            save(removeBranch(shapes, cur));
            select(parent?.id ?? root);
            close();
          }}
        >
          <strong>{cur.text}</strong>
          <p>
            {t(
              '将移除 ' + deleting.size + ' 个主题，保留原便签。' + impact + ' 个关联画框将保留当前文字并解除关联。',
              'Remove ' +
                deleting.size +
                ' topics. Original notes stay. ' +
                impact +
                ' linked frames will keep their text and detach.',
            )}
          </p>
        </Prompt>
      )}
      {popup && ['child', 'sibling', 'rename'].includes(popup) && (
        <Prompt
          key={cur.id}
          title={
            popup === 'rename'
              ? t('编辑文字', 'Edit text')
              : popup === 'child'
                ? t('新增子主题', 'Add child')
                : t('新增同级主题', 'Add sibling')
          }
          close={close}
          accept={t('保存', 'Save')}
          disabled={disabled || (popup === 'rename' && !canEdit(cur))}
          submit={(data) => {
            const text = value(data, 'text');
            if (!text) return;
            if (popup === 'rename') {
              const linked = new Set(
                nodes.filter((n) => n.id === cur.id || (cur.sourceId && cur.sourceId === n.sourceId)).map((n) => n.id),
              );
              const count = affectedPages(shapes, linked).size;
              save(
                shapes.map((s) => (s.id === cur.id ? { ...cur, text } : s)),
                t('文字已更新 · 同步至 ' + count + ' 个画框', 'Text updated in ' + count + ' linked frames'),
              );
            } else {
              const p = popup === 'child' ? cur : parent;
              if (!p) return;
              const result = addTopic(shapes, p, text, popup === 'sibling' ? cur.id : undefined);
              save(result.shapes);
              expand(p.id);
              select(result.id);
            }
            close();
          }}
        >
          <p>
            {popup === 'rename'
              ? t('关联的便签和演示页会同步更新。', 'Linked notes and slides will update too.')
              : t('已生成的演示页将在你确认后更新。', 'Existing slides change only after confirmation.')}
          </p>
          <Field name="text" label={t('输入主题', 'Topic')} value={popup === 'rename' ? cur.text : ''} required />
        </Prompt>
      )}
    </>
  );
}
