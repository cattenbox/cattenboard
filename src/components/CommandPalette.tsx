import { resourceResults } from '@/features/resources/recent';
import { useResources } from '@/features/resources/storage';
import { useQuery } from '@tanstack/react-query';
import { Network, Presentation, Bot, Command, Crosshair, FileText, ImageIcon, Loader2, PanelsTopLeft, Search } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { buildWorkspaceSearchUrl } from '@/features/home/search';
import { useAppAuth } from '@/lib/appAuth';
import type { Messages } from '@/i18n';
import { buildBoardIndex, searchBoardItems } from '@/features/board/boardSearch';
import type { BoardShape, WorkspaceSearchResult, WorkspaceSearchResultKind } from '@/types';

export type PaletteCommandItem = {
  id: string;
  label: string;
  keywords?: string[];
  shortcut?: string;
  onSelect: () => void;
};

export function filterPaletteCommands(commands: readonly PaletteCommandItem[], query: string): PaletteCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...commands];
  const terms = q.split(/\s+/).filter(Boolean);
  return commands.filter((cmd) => {
    const haystack = [cmd.label, cmd.id, ...(cmd.keywords ?? [])].join(' ').toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  apiEndpoint?: string;
  workspaceId: string;
  projectId: string;
  commands: readonly PaletteCommandItem[];
  boardShapes?: readonly BoardShape[];
  onFocusShape?: (shapeId: string) => void;
  t: Messages;
  onOpenSearchResult: (result: WorkspaceSearchResult) => void;
};

function resultIcon(kind: WorkspaceSearchResultKind) {
  if (kind === 'mindmap') return Network;
  if (kind === 'slides') return Presentation;
  if (kind === 'board') return PanelsTopLeft;
  if (kind === 'article') return FileText;
  if (kind === 'image') return ImageIcon;
  return Bot;
}

export function CommandPalette({
  open,
  onOpenChange,
  apiEndpoint,
  workspaceId,
  projectId,
  commands,
  boardShapes,
  onFocusShape,
  t,
  onOpenSearchResult,
}: CommandPaletteProps) {
  const { getToken, isSignedIn } = useAppAuth();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const searchUrl = useMemo(
    () => (open && isSignedIn ? buildWorkspaceSearchUrl(endpoint, { workspaceId, projectId, query }) : undefined),
    [endpoint, isSignedIn, open, projectId, query, workspaceId],
  );

  const searchQuery = useQuery({
    queryKey: ['command-palette-search', searchUrl],
    enabled: Boolean(searchUrl),
    queryFn: async () => {
      if (!searchUrl) return [];
      const token = workspaceId !== 'default' ? await getToken({ organizationId: workspaceId }) : await getToken();
      const res = await fetch(searchUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { results?: WorkspaceSearchResult[] };
      return data.results ?? [];
    },
  });

  const filteredCommands = useMemo(() => filterPaletteCommands(commands, query), [commands, query]);
  const searchBoard = open && Boolean(query.trim());
  const boardIndex = useMemo(
    () => searchBoard && boardShapes ? buildBoardIndex(boardShapes) : [],
    [searchBoard, boardShapes],
  );
  const boardResults = useMemo(() => searchBoardItems(boardIndex, query), [boardIndex, query]);
  const { catalog } = useResources(open && !!query.trim());
  const workspaceResults = [...resourceResults(catalog.data?.items ?? [], query, t), ...(searchQuery.data ?? [])];
  const workspaceStart = filteredCommands.length + boardResults.length;
  const totalCount = workspaceStart + workspaceResults.length;
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  // Workspace results arrive after local matches. Preserve keyboard navigation when they append.
  useEffect(() => {
    setActiveIndex(index => index < totalCount ? index : 0);
  }, [totalCount]);

  const triggerIndex = (index: number) => {
    if (index < filteredCommands.length) {
      const cmd = filteredCommands[index];
      if (cmd) {
        onOpenChange(false);
        cmd.onSelect();
      }
      return;
    }
    if (index < workspaceStart) {
      const item = boardResults[index - filteredCommands.length];
      onOpenChange(false);
      onFocusShape?.(item.id);
      return;
    }
    const result = workspaceResults[index - workspaceStart];
    if (result) {
      onOpenChange(false);
      onOpenSearchResult(result);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[130] bg-slate-950/30 backdrop-blur-xs data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-label={t.commandPalette}
          className="fixed left-1/2 top-[16vh] z-[140] w-[min(580px,calc(100vw-28px))] -translate-x-1/2 overflow-hidden rounded-2xl glass-strong shadow-xl"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              if (totalCount > 0) setActiveIndex((prev) => (prev + 1) % totalCount);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              if (totalCount > 0) setActiveIndex((prev) => (prev - 1 + totalCount) % totalCount);
            } else if (event.key === 'Enter' && totalCount > 0) {
              event.preventDefault();
              triggerIndex(activeIndex);
            }
          }}
        >
          <Dialog.Title className="sr-only">{t.commandPalette}</Dialog.Title>
          <div className="flex items-center gap-2.5 border-b border-slate-200/70 px-3.5 py-2.5 dark:border-slate-800">
            <Search size={16} className="shrink-0 text-slate-400" />
            <Input
              autoFocus
              value={query}
              placeholder={boardShapes ? t.boardPalettePlaceholder : t.commandPalettePlaceholder}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              className="border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
            />
            {searchQuery.isFetching ? <Loader2 size={14} className="animate-spin text-slate-400" /> : null}
          </div>

          <div ref={listRef} className="max-h-[min(380px,65dvh)] overflow-y-auto p-2">
            {totalCount === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-500">{t.commandPaletteNoCommands}</p>
            ) : null}

            {filteredCommands.length > 0 ? (
              <div className="mb-2">
                <div className="px-2.5 py-1 text-[11px] font-black uppercase tracking-wider text-slate-400">
                  {t.commandPaletteCommands}
                </div>
                {filteredCommands.map((cmd, idx) => {
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      data-active={active}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => triggerIndex(idx)}
                      className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
                        active ? 'bg-[rgba(var(--theme-rgb),0.10)] text-[color:var(--theme)] font-semibold' : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Command size={14} className="opacity-65" />
                        <span>{cmd.label}</span>
                      </span>
                      {cmd.shortcut ? <kbd className="font-mono text-[11px] text-slate-400">{cmd.shortcut}</kbd> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {[
              { title: t.boardPaletteResults, items: boardResults, start: filteredCommands.length },
              { title: t.searchWorkspace, items: workspaceResults, start: workspaceStart },
            ].map(group => group.items.length > 0 ? (
              <div key={group.title}>
                <div className="px-2.5 py-1 text-[11px] font-black uppercase tracking-wider text-slate-400">
                  {group.title}
                </div>
                {group.items.map((item, offset) => {
                  const idx = group.start + offset;
                  const active = idx === activeIndex;
                  const Icon = 'kind' in item ? resultIcon(item.kind) : Crosshair;
                  return (
                    <button
                      key={`${'kind' in item ? item.kind : 'shape'}-${item.id}`}
                      type="button"
                      data-active={active}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => triggerIndex(idx)}
                      className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
                        active ? 'bg-[rgba(var(--theme-rgb),0.10)] text-[color:var(--theme)] font-semibold' : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon size={14} className="shrink-0 opacity-65" />
                        <span className="truncate">{item.title}</span>
                      </span>
                      {'description' in item ? (
                        <span className="shrink-0 text-xs text-slate-400">{item.description}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null)}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
