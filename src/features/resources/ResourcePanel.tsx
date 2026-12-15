import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { ArrowLeft, Check, Copy, Network, Presentation, Plus, Redo2, Undo2, X } from 'lucide-react';
import { useAppContext } from '@/AppContext';
import { Layer } from '@/components/DocumentDialog';
import type { HomeSection } from '@/features/home/types';
import {
  parseResource,
  referenceTo,
  type Resource,
  type ResourceKind,
  type ResourceReference,
  type SavedResource,
  type ResourceLocation,
} from '../../../shared/resources';
import { newMap } from './mindmap';
import { newSlides } from './slides';
import { useResources, Conflict } from './storage';
import { Locations } from './Locations';
import { ResourcePreview, resourceDescription } from './ResourcePreview';
import { recentFirst, recentVisits, rememberVisit } from './recent';
import { MindMapEditor } from './MindMapEditor';
import { SlideEditor } from './SlideEditor';
import './resources.css';

export type DocumentTarget = ResourceKind | 'all' | ResourceReference;
type Props = { close: () => void; readOnly: boolean } & (
  | { target: { workspace: string; from: HomeSection }; host?: never; insert?: never; imports?: never }
  | {
      target: DocumentTarget;
      host: ResourceLocation;
      insert: (ref: ResourceReference) => void;
      imports?: Resource[];
    }
);
export type Translate = (zh: string, en: string) => string;
function blank(kind: ResourceKind, t: Translate) {
  return kind === 'mindmap'
    ? newMap(t('中心主题', 'Central idea'))
    : newSlides(t('未命名幻灯片', 'Untitled slides'));
}

export default function ResourcePanel({ target, close, readOnly, host, insert, imports = [] }: Props) {
  useLayoutEffect(() => {
    if (typeof target === 'string') return;
    const opener = document.activeElement;
    if (!(opener instanceof HTMLElement)) return;
    const offsets: Array<[HTMLElement, number, number]> = [];
    for (let el = opener.parentElement; el; el = el.parentElement) {
      if (el.scrollTop || el.scrollLeft) offsets.push([el, el.scrollLeft, el.scrollTop]);
    }
    return () => {
      queueMicrotask(() => {
        if (!opener.isConnected || document.querySelector('dialog[open].wb-workspace')) return;
        opener.focus({ preventScroll: true });
        for (const [el, left, top] of offsets) el.scrollTo(left, top);
      });
    };
  }, []);
  const { language, t: messages } = useAppContext();
  const t: Translate = (zh, en) => (language === 'zh' ? zh : en);
  const library = useResources();
  const { catalog, scope } = library;
  const [originalScope] = useState(scope);
  const workspace = typeof target === 'object' && 'workspace' in target ? target : null;
  const ref = typeof target === 'object' && 'resourceId' in target ? target : null;
  const create =
    workspace?.workspace === 'new-mindmap'
      ? 'mindmap'
      : workspace?.workspace === 'new-slides'
        ? 'slides'
        : null;
  const id = ref?.resourceId ?? (create ? undefined : workspace?.workspace);
  const [draft, setDraft] = useState<Resource | null>(() => (create ? blank(create, t) : null));
  const [newId] = useState(() => crypto.randomUUID());
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState(typeof target === 'string' ? target : 'all');
  const single = useQuery({
    queryKey: ['resource-original', scope, id, ref?.resourceKind],
    enabled: !!id && scope === originalScope,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const result = await library.load(id!);
      if (ref && result.item.kind !== ref.resourceKind) throw Error('Kind mismatch');
      return result;
    },
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const item = single.data?.item;
  useEffect(() => {
    if (item) rememberVisit(scope, item);
  }, [scope, item]);
  const canCreate = !readOnly && !!catalog.data?.editable;
  const canReturnToPicker = !!draft && !!host;
  const back = canReturnToPicker
    ? t('返回选择器', 'Back to picker')
    : host?.kind === 'article'
      ? t('返回文章', 'Back to article')
      : host?.kind === 'board'
        ? t('返回画布', 'Back to board')
        : workspace?.from === 'mindmaps'
          ? t('返回脑图库', 'Back to mind maps')
          : workspace?.from === 'slides'
            ? t('返回幻灯片库', 'Back to slides')
            : workspace?.from === 'recent'
              ? t('返回最近使用', 'Back to recent')
              : t('返回工作区', 'Back to workspace');
  const title = ref?.title || (workspace ? t('打开原件', 'Open original') : messages.insertReference);
  if (scope !== originalScope)
    return (
      <Layer small close={close} label={title}>
        <button onClick={close}>{t('工作区已切换，关闭后重试', 'Workspace changed. Close and retry.')}</button>
      </Layer>
    );
  const body = item ?? (canCreate ? draft : null);
  if (body)
    return (
      <ResourceEditor
        key={item?.id ?? newId}
        initial={body}
        id={item?.id ?? newId}
        version={item?.version ?? 0}
        save={library.save}
        readOnly={readOnly || (item ? !single.data?.editable : !canCreate)}
        t={t}
        back={back}
        host={host}
        close={canReturnToPicker ? () => setDraft(null) : close}
        done={(saved) => {
          rememberVisit(scope, saved);
          if (insert && !item) insert(referenceTo(saved));
          else close();
        }}
      />
    );
  const pending = id ? single.isPending : catalog.isPending;
  const failed = id ? single.isError : catalog.isError;
  const filtered = (catalog.data?.items ?? []).filter(
    (v) => (kind === 'all' || v.kind === kind) && v.title.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const items = recentFirst(filtered, recentVisits(scope));
  return (
    <Layer small close={close} label={title}>
      <header>
        <strong>{title}</strong>
        <button aria-label={messages.close} onClick={close}>
          <X />
        </button>
      </header>
      {pending && <p>{messages.loading}</p>}
      {failed && (
        <div role="alert">
          {t('无法访问，请检查工作区和权限。', 'Unavailable. Check workspace and permissions.')}
          <button onClick={() => (id ? single.refetch() : catalog.refetch())}>{messages.resourceRetry}</button>
        </div>
      )}
      {create && !pending && !failed && !canCreate && (
        <p>{t('当前工作区只读', 'This workspace is read-only')}</p>
      )}
      {insert && !ref && !pending && !failed && (
        <div className="res-picker">
          <small>
            {library.local
              ? t('仅保存在本浏览器', 'Saved in this browser only')
              : t(
                  '编辑原件会更新所有引用。移除卡片会保留原件。',
                  'Edits update every reference. Removing a card keeps the original.',
                )}
          </small>
          <input
            className="res-input"
            type="search"
            aria-label={messages.resourceFilter}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('搜索脑图或幻灯片', 'Search mind maps or slides')}
          />
          <nav>
            {(['all', 'mindmap', 'slides'] as const).map((k) => (
              <button
                key={k}
                aria-pressed={kind === k}
                className={kind === k ? 'wb-soft' : ''}
                onClick={() => setKind(k)}
              >
                {k === 'all'
                  ? messages.recentItems
                  : k === 'mindmap'
                    ? messages.openMap
                    : messages.arrangeSlides}
              </button>
            ))}
          </nav>
          <div className="res-choices">
            {!items.length && <p>{filter.trim() ? messages.searchNoResults : messages.noResources}</p>}
            {items.map((v) => (
              <div key={v.id} className="res-row">
                <ResourcePreview item={v} />
                <span>
                  <strong>{v.title}</strong>
                  <small>{resourceDescription(v, messages)}</small>
                </span>
                <button className="wb-soft" disabled={readOnly} onClick={() => insert(referenceTo(v))}>
                  {t('引用', 'Insert')}
                </button>
              </div>
            ))}
          </div>
          {canCreate && imports.length > 0 && (
            <details>
              <summary>{t('从画布导入独立副本', 'Import a copy from the board')}</summary>
              {imports.map((body, i) => (
                <button key={i} onClick={() => setDraft(body)}>
                  <Copy />
                  <span>
                    {body.kind === 'slides' ? messages.arrangeSlides : messages.openMap} · {body.title}
                  </span>
                </button>
              ))}
            </details>
          )}
          {canCreate && (
            <footer>
              <button className="wb-soft" onClick={() => setDraft(blank('mindmap', t))}>
                <Plus />
                {messages.newMindMap}
              </button>
              <button className="wb-soft" onClick={() => setDraft(blank('slides', t))}>
                <Plus />
                {messages.newSlideDeck}
              </button>
            </footer>
          )}
        </div>
      )}
    </Layer>
  );
}

function ResourceEditor({
  back,
  host,
  initial,
  id,
  version,
  readOnly,
  save,
  done,
  close,
  t,
}: {
  back: string;
  host?: ResourceLocation;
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
  const approved = useRef(false);
  const exit = () => {
    approved.current = true;
    close();
  };
  useBlocker({
    enableBeforeUnload: false,
    shouldBlockFn: () =>
      !approved.current &&
      (busy || (dirty && !window.confirm(t('放弃未保存的修改？', 'Discard unsaved changes?')))),
  });
  const leave = () => {
    if (!busy) {
      if (dirty) setDiscard(true);
      else exit();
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
      if (mounted.current && !latest.current.readOnly) {
        approved.current = true;
        latest.current.done(item);
      }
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
        <button aria-label={back} title={back} disabled={busy} onClick={leave}>
          <ArrowLeft />
          <span>{back}</span>
        </button>
        {body.kind === 'mindmap' ? <Network className="res-kind" /> : <Presentation className="res-kind" />}
        <input
          className="res-name"
          type="text"
          aria-label={t('名称', 'Name')}
          maxLength={200}
          value={body.title}
          readOnly={readOnly || busy}
          onChange={(e) => change({ ...body, title: e.target.value }, 'title')}
        />
        <small className="res-shared">{dirty ? t('未保存', 'Unsaved') : t('已保存', 'Saved')}</small>
        {version > 0 && <Locations id={id} host={host} t={t} />}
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
                : !version && host
                  ? t('保存并插入', 'Save & insert')
                  : t('保存并返回', 'Save & return')}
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
            {t('另存副本到工作区', 'Save a copy to the workspace')}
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
            <button onClick={exit}>{t('放弃', 'Discard')}</button>
            <button className="wb-primary" onClick={() => setDiscard(false)}>
              {t('继续编辑', 'Keep editing')}
            </button>
          </footer>
        </Layer>
      )}
    </Layer>
  );
}
