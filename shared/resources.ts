export type Topic = { id: string; parent: string | null; label: string; folded: boolean; color: string };
export type MindMap = { kind: 'mindmap'; title: string; layout: 'tree' | 'org'; nodes: Topic[] };
export type Slide = {
  id: string;
  title: string;
  body: string;
  notes: string;
  layout: 'cover' | 'split' | 'bullets';
  hidden: boolean;
};
export type SlideDeck = { kind: 'slides'; title: string; theme: 'ink' | 'ocean' | 'paper'; pages: Slide[] };
export type Resource = MindMap | SlideDeck;
export type ResourceKind = Resource['kind'];
export type SavedResource = Resource & { id: string; version: number };
export type ResourceSummary = Pick<SavedResource, 'id' | 'kind' | 'version' | 'title'> & {
  updatedAt?: string;
  count?: number;
  preview?: string[];
  outline?: Pick<Topic, 'label' | 'id' | 'parent'>[];
  theme?: SlideDeck['theme'];
};
export type ResourceLocation = { kind: 'board' | 'article'; id: string; title: string };
export type ResourceReference = { resourceKind: ResourceKind; resourceId: string; title: string };

export function validId(v: unknown): v is string {
  return typeof v === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function text(v: unknown, limit: number): v is string {
  return typeof v === 'string' && v.length <= limit && !v.includes('\0');
}
export function parseReference(v: unknown): ResourceReference | null {
  if (
    !record(v) ||
    !validId(v.resourceId) ||
    !text(v.title, 200) ||
    !(v.resourceKind === 'mindmap' || v.resourceKind === 'slides')
  )
    return null;
  return { resourceKind: v.resourceKind, resourceId: v.resourceId, title: v.title };
}

// Both storage adapters accept the same bounded, acyclic documents. Project
// only known fields so imports never retain board bindings or other bodies.
export function parseResource(v: unknown): Resource | null {
  if (!record(v) || !text(v.title, 200) || !v.title.trim()) return null;
  const { kind, title } = v;
  const ids = new Set<string>();
  if (kind === 'mindmap') {
    const { layout } = v;
    if (
      (layout !== 'tree' && layout !== 'org') ||
      !Array.isArray(v.nodes) ||
      !v.nodes.length ||
      v.nodes.length > 1000
    )
      return null;
    const nodes: Topic[] = [];
    for (const n of v.nodes) {
      if (
        !record(n) ||
        !validId(n.id) ||
        ids.has(n.id) ||
        !(n.parent === null || validId(n.parent)) ||
        !text(n.label, 2000) ||
        typeof n.folded !== 'boolean' ||
        typeof n.color !== 'string' ||
        !/^#[0-9a-f]{6}$/i.test(n.color)
      )
        return null;
      ids.add(n.id);
      nodes.push({ id: n.id, parent: n.parent, label: n.label, folded: n.folded, color: n.color });
    }
    if (nodes[0].parent !== null) return null;
    const parents = new Map(nodes.map((n) => [n.id, n.parent]));
    for (const n of nodes.slice(1)) {
      let p = n.parent,
        depth = 0;
      while (p && p !== nodes[0].id && depth++ < 64) p = parents.get(p) ?? null;
      if (p !== nodes[0].id) return null;
    }
    return { kind, title, layout, nodes };
  }
  if (kind === 'slides') {
    const { theme } = v;
    if (
      (theme !== 'ink' && theme !== 'ocean' && theme !== 'paper') ||
      !Array.isArray(v.pages) ||
      !v.pages.length ||
      v.pages.length > 300
    )
      return null;
    const pages: Slide[] = [];
    for (const p of v.pages) {
      if (
        !record(p) ||
        !validId(p.id) ||
        ids.has(p.id) ||
        !text(p.title, 2000) ||
        !text(p.body, 12000) ||
        !text(p.notes, 12000) ||
        typeof p.hidden !== 'boolean' ||
        (p.layout !== 'cover' && p.layout !== 'split' && p.layout !== 'bullets')
      )
        return null;
      ids.add(p.id);
      pages.push({
        id: p.id,
        title: p.title,
        body: p.body,
        notes: p.notes,
        hidden: p.hidden,
        layout: p.layout,
      });
    }
    return { kind, title, theme, pages };
  }
  return null;
}

export function referenceTo({ id, kind, title }: ResourceSummary): ResourceReference {
  return { resourceId: id, resourceKind: kind, title };
}
