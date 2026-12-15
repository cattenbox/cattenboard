import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Download, Network, PanelsTopLeft, Play, Presentation, Redo2, Undo2 } from 'lucide-react';
import { PresentationOverlay } from '../components/PresentationOverlay';
import { DeckEditor } from './DeckEditor';
import { MapEditor } from './MapEditor';
import { StudioFeedback, Field, Layer, Prompt, useStudio, value } from './common';
import { addPage, branchLines, deck, fills, orderPages } from './pages';
import { children, groupSelection, makeMap, topics, type Seed } from './topics';
import { getOrderedFrames } from '../frames';
import './studio.css';

export type Mode = 'map' | 'deck' | 'build' | 'choose';

export function BoardStudio({ start, exit, frameId }: { start: Mode; exit: () => void; frameId?: string }) {
  const ctx = useStudio();
  const { shapes, translate: t, selectedShapes, boardName, readOnly, save, onUndo, onRedo, canUndo, canRedo } = ctx;
  const selected = new Set(ctx.selectedIds);
  const chosen =
    selectedShapes.find((s) => s.topicRoot) ??
    shapes.find((s) => s.topicRoot && s.sourceId && selected.has(s.sourceId));
  const maps = shapes.filter((s) => s.topicRoot === s.id && s.type === 'rectangle');
  const [mode, setMode] = useState<Mode>(start === 'map' && !chosen ? 'choose' : start);
  const [root, setRoot] = useState(chosen?.topicRoot ?? maps[0]?.id ?? '');
  const [focus, setFocus] = useState(chosen?.id ?? root);
  const [folded, fold] = useState(new Set<string>());
  const [active, setActive] = useState(frameId ?? selectedShapes.find((s) => s.type === 'frame')?.id);
  const [notice, setNotice] = useState<{ text: string }>();
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(undefined), 2600);
    return () => clearTimeout(timeout);
  }, [notice]);
  const [play, setPlay] = useState(false);
  const [preview, setPreview] = useState(false);
  const [generate, setGenerate] = useState(false);
  const enteredFromMap = useRef(false);
  const openDeck = () => {
    enteredFromMap.current = true;
    setMode('deck');
  };
  const keys = useRef<((e: KeyboardEvent) => void) | null>(null);
  const pages = deck(shapes);
  const nodes = topics(shapes, root);
  const openMap = (id: string, target = id) => {
    setRoot(id);
    setFocus(target);
    fold(new Set());
    setMode('map');
  };
  const history = (redo: boolean) => {
    if (readOnly) return;
    const ids = ctx.selectedIds;
    if (redo) onRedo();
    else onUndo();
    ctx.onSelectionChange(ids.filter((id) => ctx.collaborationStore.getShapeById(id)));
  };
  if (mode === 'choose') {
    return (
      <Prompt title={t('脑图', 'Mind maps')} close={exit}>
        {maps.map((s) => (
          <button key={s.id} onClick={() => openMap(s.id)}>
            <Network />
            {'text' in s ? s.text : ''}
          </button>
        ))}
        {!readOnly && (
          <button className="wb-primary" onClick={() => setMode('build')}>
            {t('新建中心主题', 'New central topic')}
          </button>
        )}
      </Prompt>
    );
  }
  if (mode === 'build') {
    const { seed, skipped, recognised } = groupSelection(selectedShapes, boardName, t('分组', 'Group'), shapes);
    const items = seed.items ?? [];
    const empty = items.length === 0;
    const describe = (s: Seed): string => [s.text, ...(s.items ?? []).map(describe)].join(' · ');
    return (
      <Prompt
        title={empty ? t('新建中心主题', 'New central topic') : t('整理为脑图', 'Organize as mind map')}
        close={exit}
        disabled={readOnly}
        accept={t('创建并聚焦', 'Create and focus')}
        submit={(data) => {
          const text = recognised ? seed.text : value(data, 'root');
          if (!text) return;
          const result = makeMap(shapes, {
            ...seed,
            text,
            items: items.map((s, i) => (s.sourceId ? s : { ...s, text: value(data, 'g' + i) || s.text })),
          });
          save(result.shapes);
          openMap(result.id);
        }}
      >
        {recognised ? (
          <>
            <b>{seed.text}</b>
            <p>
              {t(
                '按现有连线识别层级。确认后创建关联脑图，原图保留。',
                'Tree detected from connectors. Confirm to create a linked map and keep the original.',
              )}
            </p>
          </>
        ) : (
          <>
            <Field name="root" label={t('中心主题', 'Central topic')} required value={empty ? '' : seed.text} />
            {!empty && (
              <p>
                {t(
                  '按画框或颜色分组，每组最多三条。原位置保留，文字同步。',
                  'Grouped by frame or color, up to three per group. Position stays, text syncs.',
                )}
              </p>
            )}
          </>
        )}
        {items.map((s, i) => (
          <div className="wb-seed" key={i} style={{ borderColor: fills[i % 4] }}>
            {s.sourceId ? <b>{s.text}</b> : <Field name={'g' + i} value={s.text} label={t('分组名称', 'Group name')} />}
            <p>{s.items?.map(describe).join(' · ')}</p>
          </div>
        ))}
        {skipped.length > 0 && (
          <p>
            {t('将跳过', 'Skipped')} ({skipped.length}) ·{' '}
            {skipped.map((s) => ('title' in s && s.title) || s.type).join('、')}
          </p>
        )}
      </Prompt>
    );
  }
  const map = mode === 'map';
  const frameIds = new Set(shapes.filter((f) => f.type === 'frame').map((f) => f.id));
  const used = new Set(
    shapes.filter((s) => s.pageSlot === 0 && s.frameId && frameIds.has(s.frameId)).map((s) => s.sourceId),
  );
  const branches = children(nodes, root).filter((n) => !used.has(n.id));
  const legacy = getOrderedFrames(shapes).filter((f) => f.pageRank === undefined);
  const firstDeck = legacy.length > 0 && !shapes.some((s) => s.type === 'frame' && s.pageRank !== undefined);
  return (
    <Layer
      close={exit}
      label={map ? t('脑图', 'Mind map') : t('幻灯片', 'Slides')}
      keys={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          history(e.shiftKey);
        } else if (map) keys.current?.(e);
      }}
    >
      <header className="wb-header">
        <div className="wb-panel">
          <button onClick={exit}>
            <ArrowLeft />
            {t('画布', 'Board')}
          </button>
          <div className="wb-name">
            <strong>{boardName}</strong>
            <small>{map ? t('脑图 / 聚焦编辑', 'Mind map / Focus') : t('幻灯片 / 编排', 'Slides / Arrange')}</small>
          </div>
          {!readOnly && (
            <>
              <button aria-label={t('撤销', 'Undo')} disabled={!canUndo} onClick={() => history(false)}>
                <Undo2 />
              </button>
              <button aria-label={t('重做', 'Redo')} disabled={!canRedo} onClick={() => history(true)}>
                <Redo2 />
              </button>
            </>
          )}
        </div>
        <div className="wb-panel">
          {map ? (
            <>
              {!readOnly && (
                <button className="wb-primary" disabled={!nodes.length} onClick={() => setGenerate(true)}>
                  <Presentation />
                  {t('生成幻灯片', 'Generate slides')}
                </button>
              )}
              <button onClick={openDeck}>
                <PanelsTopLeft />
                {t('编排幻灯片', 'Slides')} · {pages.length}
              </button>
            </>
          ) : (
            <>
              {maps.length > 0 && (
                <button onClick={() => (maps.length > 1 ? setMode('choose') : openMap(maps[0].id, focus))}>
                  <Network />
                  {t('脑图', 'Mind map')}
                </button>
              )}
              <button disabled={!pages.length} onClick={() => setPreview(true)}>
                <Download />
                {t('导出预览', 'Export preview')}
              </button>
              <button className="wb-primary" disabled={!pages.length} onClick={() => setPlay(true)}>
                <Play />
                {t('从当前页播放', 'Play from here')}
              </button>
            </>
          )}
        </div>
      </header>
      {notice && (
        <div className="wb-feedback" role="status">
          {notice.text}
        </div>
      )}
      <StudioFeedback.Provider value={(text) => setNotice({ text })}>
        {map ? (
          <MapEditor root={root} focus={focus} select={setFocus} folded={folded} fold={fold} bindKeys={keys} />
        ) : (
          <DeckEditor
            exit={enteredFromMap.current ? () => setMode('map') : exit}
            active={active}
            select={setActive}
            editTopic={openMap}
            preview={preview}
            closePreview={() => setPreview(false)}
          />
        )}
      </StudioFeedback.Provider>
      {generate && (
        <Prompt
          title={t('选择要生成的页面', 'Choose slides')}
          close={() => setGenerate(false)}
          disabled={readOnly || !branches.some((n) => children(nodes, n.id).length <= 3)}
          accept={t('生成并编排', 'Generate and arrange')}
          submit={(data) => {
            const selected = branches.filter(
              (n) => data.getAll('topic').includes(n.id) && children(nodes, n.id).length <= 3,
            );
            if (!selected.length) return;
            let next = firstDeck
              ? orderPages(
                  shapes,
                  legacy.filter((f) => data.getAll('existing').includes(f.id)).map((f) => f.id),
                )
              : shapes;
            let first = '';
            const ordered = deck(next);
            let at = ordered.findIndex((f) => /^(下一步|next steps?)$/i.test(f.title.trim()));
            if (at < 0) at = ordered.length;
            for (const n of selected) {
              const result = addPage(
                next,
                branchLines([n, ...children(nodes, n.id)]),
                at++,
                children(nodes, root).indexOf(n),
              );
              next = result.shapes;
              first ||= result.id;
            }
            if (!save(next)) return;
            setNotice({
              text: t(
                '已生成 ' + selected.length + ' 页，原画框位置不变',
                selected.length + ' slides added. Original frames stayed in place.',
              ),
            });
            setActive(first);
            setGenerate(false);
            openDeck();
          }}
        >
          <p>
            {branches.length
              ? t(
                  '每个一级主题生成一页。改字自动同步，增删主题需确认。',
                  'One slide per main branch. Text stays linked. Review structural changes before applying.',
                )
              : t(
                  '没有新分支。可找回已移出的页面，或新增一级主题。',
                  'No new branches. Re-add an existing slide or create a main topic.',
                )}
          </p>
          {branches.map((n) => {
            const kids = children(nodes, n.id),
              many = kids.length > 3;
            return (
              <label key={n.id}>
                <input type="checkbox" name="topic" value={n.id} defaultChecked={!many} disabled={many} />
                <span>
                  {n.text}
                  <small>
                    {many
                      ? t('超过三条，请先拆分分支', 'Split this branch into groups of three first')
                      : kids.map((k) => k.text).join(' · ') || t('仅标题', 'Title only')}
                  </small>
                </span>
              </label>
            );
          })}
          {firstDeck && (
            <>
              <b>{t('同时加入现有画框', 'Also include existing frames')}</b>
              {legacy.map((f) => (
                <label key={f.id}>
                  <input type="checkbox" name="existing" value={f.id} defaultChecked />
                  {f.title}
                </label>
              ))}
            </>
          )}
          {!branches.length && (
            <button
              type="button"
              onClick={() => {
                setGenerate(false);
                openDeck();
              }}
            >
              {t('查看幻灯片', 'View slides')}
            </button>
          )}
        </Prompt>
      )}
      {play && <PresentationOverlay t={ctx.t} shapes={shapes} start={active} onExit={() => setPlay(false)} />}
    </Layer>
  );
}
