import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppContext } from '@/AppContext';
import { useAppAuth } from '@/lib/appAuth';
import {
  parseResource,
  validId,
  type ResourceSummary,
  type ResourceLocation,
  type Resource,
  type SavedResource,
} from '../../../shared/resources';

const prefix = 'whiteboard.resource.v1.';
export class Conflict extends Error {}
export type Catalog = { items: ResourceSummary[]; editable: boolean };
type Loaded = { item: SavedResource; editable: boolean };
export function localResources(storage: Storage) {
  function read(id: string): (SavedResource & { updatedAt: string }) | null {
    const raw = storage.getItem(prefix + id);
    if (!raw) return null;
    const value = JSON.parse(raw);
    const body = parseResource(value);
    if (!validId(id) || !body || !Number.isSafeInteger(value.version) || value.version < 1)
      throw Error('Invalid resource');
    return {
      ...body,
      id,
      version: value.version,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
    };
  }
  function save(id: string, version: number, body: Resource) {
    const old = read(id);
    if ((old?.version ?? 0) !== version || (old && old.kind !== body.kind)) throw new Conflict();
    const item = { ...body, id, version: version + 1 };
    storage.setItem(prefix + id, JSON.stringify({ ...item, updatedAt: new Date().toISOString() }));
    return item;
  }
  function list() {
    const items: ResourceSummary[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const item = read(key.slice(prefix.length));
        if (item) items.push(summary(item, item.updatedAt));
      } catch {
        // A damaged local document must not lock the rest of the library.
      }
    }
    return {
      items: items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')),
      editable: true,
    };
  }
  return { list, read, save };
}
function summary(item: SavedResource, updatedAt = new Date().toISOString()): ResourceSummary {
  const { id, version, title, kind } = item;
  return {
    id,
    version,
    title,
    kind,
    updatedAt,
    ...(kind === 'mindmap'
      ? {
          count: item.nodes.length,
          outline: item.nodes
            .slice(0, 10)
            .map(({ id, parent, label }) => ({ id, parent, label: label.slice(0, 32) })),
        }
      : {
          count: item.pages.length,
          theme: item.theme,
          preview: [item.pages[0].title.slice(0, 80), item.pages[0].body.slice(0, 120)],
        }),
  };
}

export function useResources(enabled = true) {
  const { authEnabled, apiEndpoint } = useAppContext();
  const { getToken, isSignedIn, userId, orgId } = useAppAuth();
  const client = useQueryClient();
  const local = !authEnabled || isSignedIn === false;
  const workspace = orgId || 'default';
  const key = ['resource-library', local ? 'local' : userId, workspace, apiEndpoint];
  async function request<T>(id = '', payload?: { version: number; body: Resource }, suffix = ''): Promise<T> {
    if (!isSignedIn || !apiEndpoint) throw Error('Unavailable');
    const token = await getToken(orgId ? { organizationId: orgId } : undefined);
    if (!token) throw Error('Unavailable');
    const res = await fetch(
      apiEndpoint.replace(/\/$/, '') +
        '/resources' +
        (id ? '/' + encodeURIComponent(id) : '') +
        suffix +
        '?workspaceId=' +
        encodeURIComponent(workspace),
      {
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        ...(payload ? { method: 'PUT', body: JSON.stringify(payload) } : {}),
      },
    );
    if (res.status === 409) throw new Conflict();
    if (!res.ok) throw Error('Resource unavailable');
    return res.json();
  }
  const catalog = useQuery<Catalog>({
    queryKey: key,
    enabled: enabled && (local || !!isSignedIn),
    staleTime: 10000,
    retry: false,
    queryFn: () => (local ? localResources(localStorage).list() : request<Catalog>()),
  });
  async function load(id: string): Promise<Loaded> {
    if (!validId(id)) throw Error('Invalid id');
    if (!local) return request<Loaded>(id);
    const item = localResources(localStorage).read(id);
    if (!item) throw Error('Missing');
    return { item, editable: true };
  }
  async function save(id: string, version: number, body: Resource) {
    const write = () => localResources(localStorage).save(id, version, body);
    const item = local
      ? await (navigator.locks ? navigator.locks.request(prefix + id, write) : write())
      : (await request<{ item: SavedResource }>(id, { version, body })).item;
    await client.cancelQueries({ queryKey: key });
    client.setQueryData<Catalog>(key, (old) => ({
      editable: old?.editable ?? true,
      items: [summary(item), ...(old?.items ?? []).filter((v) => v.id !== id)],
    }));
    void client.invalidateQueries({ queryKey: key });
    return item;
  }
  async function locations(id: string) {
    if (!validId(id)) throw Error('Invalid id');
    return local ? [] : (await request<{ items: ResourceLocation[] }>(id, undefined, '/locations')).items;
  }
  return { catalog, load, save, locations, local, scope: JSON.stringify(key) };
}
