import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { createContext, useContext, useEffect, useRef } from 'react';
import { Network, Presentation, ArrowUpRight, Unlink } from 'lucide-react';
import { parseReference, type ResourceReference } from '../../../shared/resources';
import { ResourcePreview, resourceDescription } from './ResourcePreview';
import { useResources } from './storage';
import { useAppContext } from '@/AppContext';

export const ReferenceActions = createContext<{
  editable: boolean;
  open: (ref: ResourceReference) => void;
  send?: (ref: ResourceReference) => void;
} | null>(null);

function Card({ node, editor, deleteNode }: NodeViewProps) {
  const actions = useContext(ReferenceActions);
  const ref = parseReference(node.attrs);
  const { catalog } = useResources(!!actions && !!ref);
  const { t } = useAppContext();
  const current = catalog.data?.items.find(
    (item) => item.id === ref?.resourceId && item.kind === ref.resourceKind,
  );
  const map = ref?.resourceKind === 'mindmap';
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref || !actions || new URLSearchParams(window.location.search).get('reference') !== ref.resourceId)
      return;
    const frame = requestAnimationFrame(() => {
      const card = anchor.current;
      if (
        !card ||
        editor.isDestroyed ||
        editor.view.dom.querySelector('[data-card-id="' + ref.resourceId + '"]') !== card
      )
        return;
      card.scrollIntoView({ block: 'center' });
      card.querySelector('button')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, ref?.resourceId, !!actions]);
  return (
    <NodeViewWrapper contentEditable={false}>
      <div
        ref={anchor}
        data-card-id={ref?.resourceId}
        className="my-3 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel-solid)] text-[var(--ink)]"
      >
        <div className="flex items-center gap-2 p-3">
          {map ? (
            <Network className="shrink-0 text-teal-600" />
          ) : (
            <Presentation className="shrink-0 text-orange-600" />
          )}
          <span className="min-w-0 flex-1 truncate">
            <small className="block text-[var(--muted-soft)]">
              {current ? resourceDescription(current, t) : map ? t.openMap : t.arrangeSlides}
            </small>
            <strong>{current?.title ?? ref?.title ?? '—'}</strong>
          </span>
          <button
            type="button"
            title={t.openOriginal}
            aria-label={t.openOriginal}
            className="flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm hover:bg-[var(--surface-hover)]"
            disabled={!ref || !actions}
            onClick={() => ref && actions?.open(ref)}
          >
            <ArrowUpRight size={17} />
            <span className="max-[680px]:hidden">{t.openOriginal}</span>
          </button>
          {actions?.editable && (
            <button
              type="button"
              title={t.unlinkResource}
              aria-label={t.unlinkResource}
              className="grid size-10 place-items-center rounded-lg hover:bg-[var(--surface-hover)]"
              onClick={() => {
                if (editor.isEditable) deleteNode();
              }}
            >
              <Unlink size={16} />
            </button>
          )}
        </div>
        {current && ref && actions && (
          <button
            type="button"
            aria-label={current.title}
            className="block w-full bg-[var(--surface-subtle)] [&_svg]:max-h-64"
            onClick={() => actions.open(ref)}
          >
            <ResourcePreview item={current} />
          </button>
        )}
      </div>
      {ref && actions?.send && (
        <button
          type="button"
          className="mb-2 text-xs font-semibold text-[var(--theme)]"
          onClick={() => actions.send?.(ref)}
        >
          {t.sendToCanvas}
        </button>
      )}
    </NodeViewWrapper>
  );
}
export const ResourceEmbed = Node.create({
  name: 'resourceEmbed',
  group: 'block',
  atom: true,
  selectable: true,
  addNodeView() {
    return ReactNodeViewRenderer(Card);
  },
  addAttributes() {
    return { resourceId: { default: '' }, resourceKind: { default: '' }, title: { default: '' } };
  },
  parseHTML() {
    return [
      {
        tag: 'section[data-resource-embed]',
        getAttrs: (el) =>
          parseReference({
            resourceId: el.dataset.id,
            resourceKind: el.dataset.kind,
            title: el.dataset.title,
          }) ?? false,
      },
    ];
  },
  renderHTML({ node }) {
    const ref = parseReference(node.attrs);
    return [
      'section',
      {
        'data-resource-embed': '',
        'data-id': ref?.resourceId,
        'data-kind': ref?.resourceKind,
        'data-title': ref?.title,
      },
      ['strong', ref?.title || '—'],
    ];
  },
});
