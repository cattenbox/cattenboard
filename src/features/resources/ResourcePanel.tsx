import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Check, Copy, Network, PanelsTopLeft, Pencil, Plus, Redo2, Undo2, X } from 'lucide-react';
import { useAppContext } from '@/AppContext';
import { Layer } from '@/components/DocumentDialog';
import {
  parseResource,
  referenceTo,
  type Resource,
  type ResourceKind,
  type ResourceReference,
  type SavedResource,
} from '../../../shared/resources';
import { newMap } from './mindmap';
import { newSlides } from './slides';
import { useResources, Conflict } from './storage';
import { MindMapEditor } from './MindMapEditor';
import { SlideEditor } from './SlideEditor';
import './resources.css';

type Props = {
  target: ResourceKind | ResourceReference;
  close: () => void;
  readOnly: boolean;
  insert: (ref: ResourceReference) => void;
  imports?: Resource[];
};
export type Translate = (zh: string, en: string) => string;
export default function ResourcePanel(props: Props) {
  const { language } = useAppContext();
  const t: Translate = (zh, en) => (language === 'zh' ? zh : en);
  const library = useResources();
  const [scope] = useState(library.scope);
  const { target, close, readOnly, insert, imports = [] } = props;
  const ref = typeof target === 'string' ? null : target;
  const kind = typeof target === 'string' ? target : target.resourceKind;
  const name = kind === 'mindmap' ? t('脑图', 'Mind maps') : t('幻灯片', 'Slides');
  const [current, setCurrent] = useState<{
    body: Resource;
    id: string;
    version: number;
    editable: boolean;
  } | null>(null);
  const [pending, setPending] = useState(!!ref);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState('');
  const { catalog, load } = library;
  const items = catalog.data?.items.filter(
    (v) => v.kind === kind && v.title.toLowerCase().includes(filter.toLowerCase()),
  );
  const canCreate = !readOnly && catalog.data?.editable;
  const open = async (id: string) => {
    setPending(true);
    setFailed(false);
    try {
      const { item, editable } = await load(id);
      if (item.kind !== kind) throw Error();
      setCurrent({ body: item, id: item.id, version: item.version, editable });
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };
  useEffect(() => {
    if (ref) void open(ref.resourceId);
  }, [ref?.resourceId]);
  function create(body: Resource) {
    setCurrent({ body, id: crypto.randomUUID(), version: 0, editable: true });
  }
  if (scope !== library.scope)
    return (
      <Layer small close={close} label={name}>
        <button onClick={close}>{t('工作区已切换，关闭后重试', 'Workspace changed. Close and retry.')}</button>
      </Layer>
    );
  if (current)
    return (
      <ResourceEditor
        key={current.id}
        initial={current.body}
        id={current.id}
        version={current.version}
        save={library.save}
        t={t}
        readOnly={readOnly || !current.editable}
        close={ref ? close : () => setCurrent(null)}
        done={(item) => {
          if (!current.version || current.id !== item.id) insert(referenceTo(item));
          else close();
        }}
      />
    );
  return (
    <Layer small close={close} label={name}>
      <header>
        <strong>{ref?.title || name}</strong>
        <button aria-label={t('关闭', 'Close')} onClick={close}>
          <X />
        </button>
      </header>
      <div className="res-picker">
        {pending || (!ref && catalog.isPending) ? <p>{t('正在加载…', 'Loading…')}</p> : null}
        {failed || (!ref && catalog.isError) ? (
          <div role="alert">
            {t('无法访问，请检查工作区和权限。', 'Unavailable. Check your workspace and permissions.')}
            <button onClick={() => (ref ? open(ref.resourceId) : catalog.refetch())}>
              {t('重试', 'Retry')}
            </button>
          </div>
        ) : null}
        {!ref && !pending && (
          <>
            {canCreate && (
              <button
                className="wb-primary"
                onClick={() =>
                  create(
                    kind === 'mindmap'
                      ? newMap(t('中心主题', 'Central idea'))
                      : newSlides(t('未命名演示', 'Untitled presentation')),
                  )
                }
              >
                <Plus />
                {kind === 'mindmap' ? t('新建脑图', 'New mind map') : t('新建幻灯片', 'New deck')}
              </button>
            )}
            {canCreate &&
              imports.map((body, i) => (
                <button key={i} className="wb-soft" onClick={() => create(body)}>
                  <Copy />
                  <span>
                    {kind === 'slides'
                      ? t('导入画框文字', 'Import frame text')
                      : t('从画布复制', 'Copy from canvas')}{' '}
                    · {body.title}
                  </span>
                </button>
              ))}
            {canCreate && imports.length > 0 && (
              <small>
                {t(
                  '导入独立副本，后续修改不会回写原画布。',
                  'Imports are independent copies of canvas content.',
                )}
              </small>
            )}
            <input
              type="search"
              className="res-input"
              placeholder={t('搜索已有内容', 'Search library')}
              aria-label={t('搜索已有内容', 'Search library')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {items?.length === 0 && <p>{t('没有找到匹配的内容', 'No matching items')}</p>}
            {items?.map((item) => (
              <div className="res-row" key={item.id}>
                <button onClick={() => open(item.id)}>
                  {kind === 'mindmap' ? <Network /> : <PanelsTopLeft />}
                  <span>{item.title}</span>
                  {canCreate && <Pencil />}
                </button>
                {!readOnly && (
                  <button className="wb-soft" onClick={() => insert(referenceTo(item))}>
                    {t('引用', 'Insert')}
                  </button>
                )}
              </div>
            ))}
            <small>
              {library.local
                ? t('仅保存在本浏览器', 'Saved in this browser only')
                : t(
                    '工作区共享 · 编辑会更新全部引用，移除引用会保留原件',
                    'Shared in this workspace. Edits update all references. Removing a card keeps the original.',
                  )}
            </small>
          </>
        )}
      </div>
    </Layer>
  );
}

function ResourceEditor({
  initial,
  id,
  version,
  readOnly,
  save,
  done,
  close,
  t,
}: {
  initial: Resource;
  id: string;
  version: number;
  readOnly: boolean;
  save: ReturnType<typeof useResources>['save'];
  done: (item: SavedResource) => void;
  close: () => void;
  t: Translate;
}) {
  const [body, setBody] = useState(initial);
  const latest = useRef({ done, readOnly });
  latest.current = { done, readOnly };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const past = useRef<Resource[]>([]),
    future = useRef<Resource[]>([]);
  const typing = useRef({ key: '', time: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [discard, setDiscard] = useState(false);
  const dirty = !readOnly && (!version || body !== initial);
  useEffect(() => {
    if (!dirty) return;
    function guard(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  const leave = () => {
    if (!busy) {
      if (dirty) setDiscard(true);
      else close();
    }
  };
  function change(next: Resource, key = '') {
    if (readOnly || busy || next === body) return;
    const time = Date.now();
    if (!key || typing.current.key !== key || time - typing.current.time > 800) {
      past.current.push(body);
      if (past.current.length > 80) past.current.shift();
    }
    typing.current = { key, time };
    future.current = [];
    setBody(next);
    setError('');
  }
  function undo(redo = false) {
    if (readOnly || busy) return;
    const previous = (redo ? future : past).current.pop();
    if (previous) {
      typing.current.key = '';
      const stack = redo ? past : future;
      stack.current.push(body);
      setBody(previous);
    }
  }
  async function commit(copy = false) {
    if (busy || readOnly) return;
    const value = parseResource({ ...body, title: body.title.trim() });
    if (!value) {
      setError(t('请填写名称，并检查内容长度和层级。', 'Enter a name and check content length and depth.'));
      return;
    }
    setBusy(true);
    try {
      const item = await save(copy ? crypto.randomUUID() : id, copy ? 0 : version, value);
      if (mounted.current && !latest.current.readOnly) latest.current.done(item);
    } catch (e) {
      if (e instanceof Conflict) setConflict(true);
      else setError(t('保存失败，修改仍在，请重试。', 'Save failed. Your edits are here. Retry.'));
    } finally {
      setBusy(false);
    }
  }
  function keys(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (!conflict) void commit();
    }
    if (e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo(e.shiftKey);
    }
  }
  const label = body.kind === 'mindmap' ? t('脑图', 'Mind map') : t('幻灯片', 'Slides');
  return (
    <Layer label={label} close={leave} keys={keys}>
      <header className="wb-panel res-head">
        <button aria-label={t('返回', 'Back')} disabled={busy} onClick={leave}>
          <ArrowLeft />
        </button>
        <strong>{label}</strong>
        {version > 0 && !readOnly && (
          <small className="res-shared">
            {t('编辑原件 · 全部引用生效', 'Original · edits update all references')}
          </small>
        )}
        <input
          className="res-name"
          type="text"
          aria-label={t('名称', 'Name')}
          maxLength={200}
          value={body.title}
          readOnly={readOnly || busy}
          onChange={(e) => change({ ...body, title: e.target.value }, 'title')}
        />
        {readOnly ? (
          <small>{t('只读', 'View only')}</small>
        ) : (
          <>
            <button
              aria-label={t('撤销', 'Undo')}
              disabled={!past.current.length || busy}
              onClick={() => undo()}
            >
              <Undo2 />
            </button>
            <button
              aria-label={t('重做', 'Redo')}
              disabled={!future.current.length || busy}
              onClick={() => undo(true)}
            >
              <Redo2 />
            </button>
            <button
              className="wb-primary"
              disabled={busy || conflict}
              onClick={() => (dirty ? commit() : close())}
            >
              <Check />
              {busy
                ? t('保存中', 'Saving')
                : !version
                  ? t('保存并引用', 'Save & insert')
                  : dirty
                    ? t('保存', 'Save')
                    : t('完成', 'Done')}
            </button>
          </>
        )}
      </header>
      {error && (
        <div className="wb-panel" role="alert">
          {error}
        </div>
      )}
      {conflict && (
        <div className="wb-panel" role="alert">
          {t('已有更新版本，原件未被覆盖。', 'A newer version exists. The original was preserved.')}
          <button disabled={busy} onClick={() => commit(true)}>
            {t('另存并引用副本', 'Save & insert copy')}
          </button>
        </div>
      )}
      {body.kind === 'mindmap' ? (
        <MindMapEditor value={body} change={change} readOnly={readOnly || busy} t={t} />
      ) : (
        <SlideEditor value={body} change={change} readOnly={readOnly || busy} t={t} />
      )}
      {discard && (
        <Layer label={t('未保存', 'Unsaved changes')} small close={() => setDiscard(false)}>
          <strong>{t('放弃未保存的修改？', 'Discard unsaved changes?')}</strong>
          <footer>
            <button onClick={close}>{t('放弃', 'Discard')}</button>
            <button className="wb-primary" onClick={() => setDiscard(false)}>
              {t('继续编辑', 'Keep editing')}
            </button>
          </footer>
        </Layer>
      )}
    </Layer>
  );
}
