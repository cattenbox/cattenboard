import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { createContext, useContext } from 'react';
import { Network, PanelsTopLeft, ArrowUpRight } from 'lucide-react';
import { parseReference, type ResourceReference } from '../../../shared/resources';
import { useResources } from './storage';
import { useAppContext } from '@/AppContext';

export const ReferenceActions = createContext<{
  open: (ref: ResourceReference) => void;
  send?: (ref: ResourceReference) => void;
} | null>(null);

function Card({ node }: NodeViewProps) {
  const actions = useContext(ReferenceActions);
  const ref = parseReference(node.attrs);
  const { catalog } = useResources(!!actions && !!ref);
  const { t } = useAppContext();
  const current = catalog.data?.items.find(
    (item) => item.id === ref?.resourceId && item.kind === ref.resourceKind,
  );
  const map = ref?.resourceKind === 'mindmap';
  return (
    <NodeViewWrapper contentEditable={false}>
      <button
        type="button"
        className="my-3 flex w-full items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel-solid)] p-4 text-left text-[var(--ink)] hover:bg-[var(--surface-hover)]"
        disabled={!ref || !actions}
        onClick={() => ref && actions?.open(ref)}
      >
        {map ? <Network className="text-teal-600" /> : <PanelsTopLeft className="text-indigo-500" />}
        <span className="flex-1 truncate">
          <small className="block text-[var(--muted-soft)]">{map ? t.openMap : t.arrangeSlides}</small>
          <strong>{current?.title ?? ref?.title ?? '—'}</strong>
        </span>
        <ArrowUpRight size={17} />
      </button>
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
