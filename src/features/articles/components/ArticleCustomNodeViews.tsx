import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Check, ChevronRight, Columns2, Copy, Eye, Minus, PanelsTopLeft, Plus, UnfoldHorizontal, WrapText } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useAppContext } from '@/AppContext';
import { parseMermaidToShapes } from '@/features/board/mermaidImport';
import { getBoardShapeRect } from '@/features/board/boardVisibility';
import { createMinimapLayout, worldToMinimap } from '@/features/board/components/minimapGeometry';
import { CALLOUT_EMOJIS, CALLOUT_TONES, CODE_BLOCK_LANGUAGES, type CalloutTone } from '../articleEditorConfig';

export function CalloutNodeView({ node, editor, updateAttributes }: NodeViewProps) {
  const { t } = useAppContext();
  const isEditable = editor.isEditable;
  const [emojiMenuOpen, setEmojiMenuOpen] = useState(false);
  const toneKey = (typeof node.attrs.tone === 'string' && node.attrs.tone in CALLOUT_TONES
    ? node.attrs.tone
    : 'info') as CalloutTone;
  const tone = CALLOUT_TONES[toneKey];
  const displayEmoji = typeof node.attrs.emoji === 'string' && node.attrs.emoji ? node.attrs.emoji : '💡';

  return (
    <NodeViewWrapper
      as="aside"
      data-callout=""
      data-tone={toneKey}
      style={{ background: tone.bg, borderColor: tone.border }}
      className="group/callout relative my-4 flex items-start gap-3 rounded-xl border p-4 transition-colors"
    >
      <div contentEditable={false} className="relative shrink-0 select-none">
        <button
          type="button"
          disabled={!isEditable}
          title={t.calloutChangeIcon}
          aria-label={t.calloutChangeIcon}
          style={{ background: tone.badgeBg }}
          onClick={() => {
            if (!isEditable) return;
            setEmojiMenuOpen((open) => !open);
          }}
          className="grid size-7 cursor-pointer place-items-center rounded-lg text-base shadow-2xs transition-transform hover:scale-105 disabled:cursor-default disabled:hover:scale-100"
        >
          {displayEmoji}
        </button>
        {isEditable && emojiMenuOpen ? (
          <div className="absolute left-0 top-9 z-[120] grid w-44 grid-cols-5 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-800 dark:bg-slate-900">
            {CALLOUT_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  if (!isEditable) return;
                  updateAttributes({ emoji });
                  setEmojiMenuOpen(false);
                }}
                className="grid size-7 cursor-pointer place-items-center rounded-md text-base hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {emoji}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <NodeViewContent as="div" className="min-w-0 flex-1 leading-7 text-slate-800 outline-none dark:text-slate-100" />

      {isEditable ? (
        <div
          contentEditable={false}
          aria-label={t.calloutToneLabel}
          className="flex shrink-0 items-center gap-1 rounded-full border border-slate-200/80 bg-white/90 px-1.5 py-1 opacity-0 shadow-2xs transition-opacity group-hover/callout:opacity-100 focus-within:opacity-100 dark:border-slate-700 dark:bg-slate-900/90"
        >
          {(Object.keys(CALLOUT_TONES) as CalloutTone[]).map((key) => (
            <button
              key={key}
              type="button"
              title={CALLOUT_TONES[key].label}
              aria-label={CALLOUT_TONES[key].label}
              style={{ background: CALLOUT_TONES[key].swatch }}
              onClick={() => {
                if (!isEditable) return;
                updateAttributes({ tone: key });
              }}
              className={`size-3.5 cursor-pointer rounded-full transition-transform hover:scale-115 ${
                toneKey === key ? 'ring-2 ring-slate-900 ring-offset-1 dark:ring-white' : ''
              }`}
            />
          ))}
        </div>
      ) : null}
    </NodeViewWrapper>
  );
}

export function TaskItemNodeView({ node, editor, updateAttributes }: NodeViewProps) {
  const isEditable = editor.isEditable;
  const checked = Boolean(node.attrs.checked);

  return (
    <NodeViewWrapper
      as="div"
      data-task-item=""
      data-checked={String(checked)}
      className="flex items-start gap-2.5"
    >
      <span contentEditable={false} className="flex h-7 shrink-0 items-center select-none">
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          disabled={!isEditable}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!isEditable) return;
            updateAttributes({ checked: !checked });
          }}
          className={`grid size-[18px] cursor-pointer place-items-center rounded-[5px] border transition-colors disabled:cursor-not-allowed disabled:opacity-70 ${
            checked
              ? 'border-[color:var(--theme)] bg-[color:var(--theme)] text-white'
              : 'border-slate-300 bg-white hover:border-[color:var(--theme)] dark:border-slate-600 dark:bg-slate-900'
          }`}
        >
          {checked ? <Check size={12} strokeWidth={3} /> : null}
        </button>
      </span>
      <NodeViewContent
        as="div"
        className={`min-w-0 flex-1 leading-7 [&_p]:!my-0 ${checked ? 'text-slate-400 line-through' : 'text-slate-800 dark:text-slate-100'}`}
      />
    </NodeViewWrapper>
  );
}

export function ToggleBlockNodeView({ node, editor, updateAttributes }: NodeViewProps) {
  const { t } = useAppContext();
  const isEditable = editor.isEditable;
  const [localOpen, setLocalOpen] = useState<boolean>(() => node.attrs.open !== false);
  const isOpen = isEditable ? node.attrs.open !== false : localOpen;
  const summary = typeof node.attrs.summary === 'string' ? node.attrs.summary : '';

  return (
    <NodeViewWrapper
      as="div"
      data-toggle-block=""
      className="my-4 rounded-xl border border-slate-200/90 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/50"
    >
      <div contentEditable={false} className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!isEditable) {
              setLocalOpen((prev) => !prev);
              return;
            }
            updateAttributes({ open: !isOpen });
          }}
          aria-expanded={isOpen}
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-slate-800"
        >
          <ChevronRight size={15} className={`transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`} />
        </button>
        <input
          type="text"
          value={summary}
          readOnly={!isEditable}
          placeholder={t.toggleSummaryPlaceholder}
          onChange={(event) => {
            if (!isEditable) return;
            updateAttributes({ summary: event.target.value });
          }}
          className="min-w-0 flex-1 bg-transparent text-sm font-bold text-slate-900 outline-none placeholder:font-medium placeholder:text-slate-400 dark:text-slate-100"
        />
      </div>
      <div className={isOpen ? 'mt-2 border-l-2 border-slate-200 pl-4 dark:border-slate-700' : 'hidden'}>
        <NodeViewContent
          as="div"
          className="min-w-0 [&_[data-node-view-content-react]>:first-child]:!mt-0 [&_[data-node-view-content-react]>:last-child]:!mb-0"
        />
      </div>
    </NodeViewWrapper>
  );
}

export function ColumnsNodeView({ node, editor, getPos }: NodeViewProps) {
  const { t } = useAppContext();
  const isEditable = editor.isEditable;
  const colCount = Math.min(4, Math.max(2, node.childCount));

  const addColumn = () => {
    if (!isEditable || node.childCount >= 4 || typeof getPos !== 'function') return;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const insertPos = pos + node.nodeSize - 1;
    editor
      .chain()
      .focus()
      .insertContentAt(insertPos, { type: 'column', content: [{ type: 'paragraph' }] })
      .run();
  };

  const removeLastColumn = () => {
    if (!isEditable || node.childCount <= 2 || typeof getPos !== 'function') return;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const lastChild = node.lastChild;
    if (!lastChild) return;
    const from = pos + node.nodeSize - 1 - lastChild.nodeSize;
    const to = pos + node.nodeSize - 1;
    editor.chain().focus().deleteRange({ from, to }).run();
  };

  const unwrapColumns = () => {
    if (!isEditable || typeof getPos !== 'function') return;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const blocks: unknown[] = [];
    node.forEach((col) => {
      col.forEach((child) => {
        blocks.push(child.toJSON());
      });
    });
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContentAt(pos, blocks.length ? blocks : [{ type: 'paragraph' }])
      .run();
  };

  const gridColsClass =
    colCount === 4
      ? 'grid-cols-4 max-[860px]:grid-cols-2 max-[600px]:grid-cols-1'
      : colCount === 3
        ? 'grid-cols-3 max-[720px]:grid-cols-1'
        : 'grid-cols-2 max-[640px]:grid-cols-1';

  return (
    <NodeViewWrapper as="div" data-columns="" data-col-count={colCount} className="group/columns relative my-5">
      {isEditable ? (
        <div
          contentEditable={false}
          className="mb-1.5 flex items-center justify-end gap-1 opacity-0 transition-opacity group-hover/columns:opacity-100 focus-within:opacity-100"
        >
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400">
            <Columns2 size={12} />
            {colCount}
          </span>
          <button
            type="button"
            disabled={node.childCount >= 4}
            title={t.columnsAdd}
            aria-label={t.columnsAdd}
            onClick={addColumn}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <Plus size={11} />
          </button>
          <button
            type="button"
            disabled={node.childCount <= 2}
            title={t.columnsRemove}
            aria-label={t.columnsRemove}
            onClick={removeLastColumn}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <Minus size={11} />
          </button>
          <button
            type="button"
            title={t.columnsUnwrap}
            aria-label={t.columnsUnwrap}
            onClick={unwrapColumns}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <UnfoldHorizontal size={11} />
          </button>
        </div>
      ) : null}
      <NodeViewContent
        as="div"
        className={`grid gap-4 ${gridColsClass} [&>[data-node-view-content-react]]:contents [&_[data-column]]:min-w-0 [&_[data-column]]:rounded-xl [&_[data-column]]:border [&_[data-column]]:border-dashed [&_[data-column]]:border-slate-200/90 [&_[data-column]]:bg-slate-50/40 [&_[data-column]]:p-3 [&_[data-column]>:first-child]:!mt-0 [&_[data-column]>:last-child]:!mb-0 dark:[&_[data-column]]:border-slate-800`}
      />
    </NodeViewWrapper>
  );
}

export function CodeBlockNodeView({ node, editor, updateAttributes }: NodeViewProps) {
  const ctx = useAppContext();
  const { t } = ctx;
  const isEditable = editor.isEditable;
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : '';
  const [localWrap, setLocalWrap] = useState<boolean>(() => Boolean(node.attrs.wrap));
  const wrap = isEditable ? Boolean(node.attrs.wrap) : localWrap;
  const [copied, setCopied] = useState(false);
  const [previewMermaid, setPreviewMermaid] = useState(false);

  const codeText = node.textContent;
  const isMermaid = language === 'mermaid';

  const mermaidPreview = useMemo(() => {
    if (!isMermaid || !previewMermaid || !codeText.trim()) return null;
    const parsed = parseMermaidToShapes(codeText, { x: 0, y: 0 });
    if (!parsed || parsed.shapes.length === 0) return null;
    const items = parsed.shapes.map((shape) => {
      const rect = getBoardShapeRect(shape);
      return {
        id: shape.id,
        kind: shape.type === 'connector' ? ('line' as const) : ('box' as const),
        x: rect.x,
        y: rect.y,
        width: Math.max(8, rect.width),
        height: Math.max(8, rect.height),
        label: 'text' in shape && typeof shape.text === 'string' ? shape.text : '',
      };
    });
    const layout = createMinimapLayout(items, { x: -300, y: -200, width: 600, height: 400 });
    return { items, layout };
  }, [codeText, isMermaid, previewMermaid]);

  const copyCode = async () => {
    if (!navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard permission rejections
    }
  };

  const insertMermaidToCanvas = () => {
    if (!isEditable || ctx.collabReadOnly) return;
    const center = {
      x: (window.innerWidth / 2 - ctx.position.x) / ctx.scale,
      y: (window.innerHeight / 2 - ctx.position.y) / ctx.scale,
    };
    const pasted = ctx.onPasteSpecialText(codeText, center);
    if (!pasted) {
      ctx.notify(t.importFailed, 'warning');
    }
  };

  return (
    <NodeViewWrapper as="div" className="my-4 overflow-hidden rounded-xl border border-slate-800 bg-slate-950 text-slate-50 shadow-sm">
      <div contentEditable={false} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs select-none">
        <select
          aria-label={t.codeLanguage}
          value={language}
          disabled={!isEditable}
          onChange={(event) => {
            if (!isEditable) return;
            updateAttributes({ language: event.target.value });
          }}
          className="h-6 cursor-pointer rounded bg-slate-800 px-2 text-xs font-semibold text-slate-200 outline-none hover:bg-slate-700 disabled:cursor-default disabled:opacity-70"
        >
          {CODE_BLOCK_LANGUAGES.map((opt) => (
            <option key={opt.value || 'plain'} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5">
          {isMermaid ? (
            <>
              <button
                type="button"
                onClick={() => setPreviewMermaid((v) => !v)}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded bg-slate-800 px-2 text-[11px] font-semibold text-cyan-300 hover:bg-slate-700"
              >
                <Eye size={12} />
                {previewMermaid ? t.codeMermaidSource : t.codeMermaidPreview}
              </button>
              {isEditable && !ctx.collabReadOnly ? (
                <button
                  type="button"
                  onClick={insertMermaidToCanvas}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded bg-cyan-600/25 px-2 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-600/40"
                >
                  <PanelsTopLeft size={12} />
                  {t.codeMermaidInsertCanvas}
                </button>
              ) : null}
            </>
          ) : null}

          <button
            type="button"
            aria-pressed={wrap}
            onClick={() => {
              if (!isEditable) {
                setLocalWrap((prev) => !prev);
                return;
              }
              updateAttributes({ wrap: !wrap });
            }}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors ${
              wrap ? 'bg-slate-700 text-white' : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <WrapText size={12} />
            {wrap ? t.codeWrapOn : t.codeWrapOff}
          </button>

          <button
            type="button"
            onClick={() => void copyCode()}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded bg-slate-800/80 px-2 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
          >
            {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            {copied ? t.codeCopied : t.codeCopy}
          </button>
        </div>
      </div>

      {mermaidPreview ? (
        <div contentEditable={false} className="border-b border-slate-800 bg-slate-900/50 p-4">
          <svg viewBox={`0 0 ${mermaidPreview.layout.width} ${mermaidPreview.layout.height}`} className="mx-auto h-40 max-w-full">
            {mermaidPreview.items.map((item) => {
              const p1 = worldToMinimap({ x: item.x, y: item.y }, mermaidPreview.layout);
              const p2 = worldToMinimap({ x: item.x + item.width, y: item.y + item.height }, mermaidPreview.layout);
              const x = Math.min(p1.x, p2.x);
              const y = Math.min(p1.y, p2.y);
              const w = Math.max(3, Math.abs(p2.x - p1.x));
              const h = Math.max(3, Math.abs(p2.y - p1.y));
              return (
                <rect
                  key={item.id}
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={2}
                  fill={item.kind === 'line' ? '#38bdf8' : '#1e293b'}
                  stroke="#38bdf8"
                  strokeWidth={1.2}
                />
              );
            })}
          </svg>
        </div>
      ) : null}

      <pre className={`!my-0 !rounded-none !bg-transparent p-4 font-mono text-sm leading-6 ${wrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-pre'}`}>
        <NodeViewContent as={'code' as never} />
      </pre>
    </NodeViewWrapper>
  );
}
