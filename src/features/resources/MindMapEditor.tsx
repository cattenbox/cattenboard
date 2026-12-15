import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronsUp,
  ChevronsDown,
  Maximize2,
  Minus,
  Plus,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MindMap, Topic } from '../../../shared/resources';
import type { Translate } from './ResourcePanel';
import { addTopic, moveTopic, removeTopic, branch } from './mindmap';

export function MindMapEditor({
  value,
  change,
  readOnly,
  t,
}: {
  value: MindMap;
  change: (v: MindMap, key?: string) => void;
  readOnly: boolean;
  t: Translate;
}) {
  const [selected, select] = useState(value.nodes[0].id);
  const [zoom, setZoom] = useState(1);
  const [search, setSearch] = useState('');
  const [viewFold, setViewFold] = useState(new Set(value.nodes.filter((n) => n.folded).map((n) => n.id)));
  const drag = useRef<{ x: number; y: number } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const focus = useRef(false);
  const clicked = useRef<string | null>(null);
  const active = value.nodes.find((n) => n.id === selected) ?? value.nodes[0];
  const descendants = branch(value, active.id);
  const children = new Map<string | null, Topic[]>();
  for (const n of value.nodes) {
    const list = children.get(n.parent) ?? [];
    list.push(n);
    children.set(n.parent, list);
  }
  const peers = children.get(active.parent)!;
  const index = peers.indexOf(active);
  const matches = search.trim()
    ? value.nodes.filter((n) => n.label.toLowerCase().includes(search.trim().toLowerCase()))
    : [];
  useEffect(() => {
    const field = scroll.current?.querySelector<HTMLTextAreaElement>('[data-active=true] textarea');
    field?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focus.current) {
      field?.focus();
      field?.select();
      focus.current = false;
    }
  }, [active.id, value.layout, zoom]);
  function patch(node: Topic, attrs: Partial<Topic>, key = '') {
    change({ ...value, nodes: value.nodes.map((n) => (n === node ? { ...n, ...attrs } : n)) }, key);
  }
  function add(parent: string) {
    const after = parent === active.parent ? active.id : undefined;
    const next = addTopic(value, parent, t('新主题', 'New topic'), after);
    if (next.nodes.length > 1000) return;
    change(next);
    focus.current = true;
    select(next.nodes[after ? value.nodes.indexOf(active) + 1 : next.nodes.length - 1].id);
  }
  function fit() {
    const el = scroll.current;
    const tree = el?.querySelector<HTMLElement>('.res-tree');
    if (!el || !tree) return;
    setZoom(Math.max(0.1, Math.min(1, el.clientWidth / tree.offsetWidth, el.clientHeight / tree.offsetHeight)));
  }
  function reorder(delta: number) {
    const other = peers[index + delta];
    if (!other) return;
    change({ ...value, nodes: value.nodes.map((n) => (n === active ? other : n === other ? active : n)) });
  }
  function foldAll(folded: boolean) {
    if (readOnly) setViewFold(new Set(folded ? value.nodes.slice(1).map((n) => n.id) : []));
    else
      change({
        ...value,
        nodes: value.nodes.map((n) => ({ ...n, folded: !!n.parent && folded && children.has(n.id) })),
      });
    select(value.nodes[0].id);
  }
  function render(node: Topic): ReactNode {
    const kids = children.get(node.id) ?? [];
    const folded = !search && (readOnly ? viewFold.has(node.id) : node.folded);
    return (
      <li key={node.id} style={{ '--branch': node.color } as CSSProperties}>
        <div
          data-active={node === active}
          data-match={matches.includes(node)}
          className="res-topic"
          onClick={() => select(node.id)}
          onDragOver={(e) => {
            if (!readOnly) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            const id = e.dataTransfer.getData('application/x-topic');
            if (!readOnly && value.nodes.some((n) => n.id === id)) {
              change(moveTopic(value, id, node.id));
              select(id);
            }
          }}
        >
          <span
            className="res-grip"
            title={t('拖到另一主题下', 'Drag to reparent')}
            draggable={!readOnly && !!node.parent}
            onDragStart={(e) => e.dataTransfer.setData('application/x-topic', node.id)}
          >
            ⠿
          </span>
          <textarea
            aria-label={t('主题', 'Topic')}
            rows={Math.min(
              6,
              Math.max(1, node.label.split('\n').length, Math.ceil([...node.label].length / 9)),
            )}
            readOnly={readOnly}
            maxLength={2000}
            onPointerDown={() => {
              clicked.current = node.id;
            }}
            onBlur={() => {
              clicked.current = null;
            }}
            value={node.label}
            onFocus={() => select(node.id)}
            onChange={(e) => patch(node, { label: e.target.value }, node.id)}
            onKeyDown={(e) => {
              if (readOnly || e.nativeEvent.isComposing || e.shiftKey) return;
              if (e.altKey || e.ctrlKey || e.metaKey) return;
              if (e.key === 'Enter' || e.key === 'Insert' || (e.key === 'Tab' && clicked.current === node.id)) {
                clicked.current = null;
                e.preventDefault();
                add(e.key === 'Enter' ? node.parent || node.id : node.id);
              }
            }}
          />
          {kids.length > 0 && (
            <button
              aria-label={folded ? t('展开', 'Expand') : t('折叠', 'Collapse')}
              onClick={() => {
                if (!readOnly) patch(node, { folded: !folded });
                else {
                  const set = new Set(viewFold);
                  if (folded) set.delete(node.id);
                  else set.add(node.id);
                  setViewFold(set);
                }
              }}
            >
              {folded ? kids.length : <Minus />}
            </button>
          )}
        </div>
        {kids.length > 0 && !folded && <ul>{kids.map(render)}</ul>}
      </li>
    );
  }
  return (
    <>
      <div className="res-tools res-map-search">
        <button aria-label={t('全部展开', 'Expand all')} onClick={() => foldAll(false)}>
          <ChevronsDown />
        </button>
        <button aria-label={t('收起分支', 'Collapse branches')} onClick={() => foldAll(true)}>
          <ChevronsUp />
        </button>
        <input
          type="search"
          className="res-input"
          placeholder={t('查找主题', 'Find topic')}
          aria-label={t('查找主题', 'Find topic')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches.length)
              select(matches[(matches.indexOf(active) + 1) % matches.length].id);
          }}
        />
        {search && <small>{matches.length}</small>}
        <button
          className="res-fit"
          title={t('适应窗口', 'Fit to window')}
          aria-label={t('适应窗口', 'Fit to window')}
          onClick={fit}
        >
          <Maximize2 />
        </button>
      </div>
      <div
        ref={scroll}
        className="res-scroll"
        onPointerDown={(e) => {
          if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as HTMLElement).closest('.res-topic'))
            return;
          const el = e.currentTarget;
          el.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop };
        }}
        onPointerMove={(e) => {
          if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <ul className={'res-tree ' + value.layout} style={{ zoom }}>
          {render(value.nodes[0])}
        </ul>
      </div>
      <footer className="res-tools res-map-actions">
        {!readOnly && (
          <>
            <button className="wb-soft" onClick={() => add(active.id)} disabled={value.nodes.length >= 1000}>
              <Plus />
              {t('子主题', 'Child')}
            </button>
            <button
              disabled={!active.parent || value.nodes.length >= 1000}
              onClick={() => active.parent && add(active.parent)}
            >
              {t('同级主题', 'Sibling')}
            </button>
            <button aria-label={t('同级上移', 'Move topic up')} disabled={!index} onClick={() => reorder(-1)}>
              <ArrowUp />
            </button>
            <button
              aria-label={t('同级下移', 'Move topic down')}
              disabled={index === peers.length - 1}
              onClick={() => reorder(1)}
            >
              <ArrowDown />
            </button>
            <select
              aria-label={t('布局', 'Layout')}
              value={value.layout}
              onChange={(e) => change({ ...value, layout: e.target.value === 'org' ? 'org' : 'tree' })}
            >
              <option value="tree">{t('向右生长', 'Horizontal')}</option>
              <option value="org">{t('向下生长', 'Vertical')}</option>
            </select>
            {active.parent && (
              <select
                aria-label={t('移动到父主题', 'Move under')}
                value={active.parent}
                onChange={(e) => change(moveTopic(value, active.id, e.target.value))}
              >
                {value.nodes
                  .filter((n) => !descendants.has(n.id))
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {t('上级', 'Parent')} · {n.label.slice(0, 40)}
                    </option>
                  ))}
              </select>
            )}
            <input
              type="color"
              aria-label={t('主题颜色', 'Topic color')}
              value={active.color}
              onChange={(e) => patch(active, { color: e.target.value }, 'color')}
            />
            <button
              aria-label={t('删除分支', 'Delete branch')}
              disabled={!active.parent}
              onClick={() => {
                if (active.parent) {
                  change(removeTopic(value, active.id));
                  select(active.parent);
                }
              }}
            >
              <Trash2 />
            </button>
          </>
        )}

        <button aria-label={t('缩小', 'Zoom out')} onClick={() => setZoom(Math.max(0.1, zoom - 0.1))}>
          <ZoomOut />
        </button>
        <button onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button aria-label={t('放大', 'Zoom in')} onClick={() => setZoom(Math.min(2, zoom + 0.1))}>
          <ZoomIn />
        </button>
        <small>
          {value.nodes.length} {t('个主题', 'topics')}
        </small>
        {!readOnly && (
          <small>
            {t(
              '点击后 Tab 新增子主题 · Enter 同级 · 拖动手柄改变层级',
              'Click then Tab for a child · Enter for a sibling · Drag to reparent',
            )}
          </small>
        )}
      </footer>
    </>
  );
}
