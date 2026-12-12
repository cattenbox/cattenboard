import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { ExternalLink, PanelsTopLeft } from 'lucide-react';
import { useMemo } from 'react';
import { useAppContext } from '@/AppContext';
import { Button } from '@/components/ui/button';
import { getBoardShapeRect } from '@/features/board/boardVisibility';
import { createMinimapLayout, worldToMinimap } from '@/features/board/components/minimapGeometry';
import { normalizeBoardSnapshot } from '@/features/ai-jobs/aiJobClientHelpers';
import { useAppAuth } from '@/lib/appAuth';
import type { BoardShape } from '@/types';

function shapePreviewColor(shape: BoardShape): string {
  if (shape.type === 'frame') return '#94a3b8';
  if (shape.type === 'sticky') return shape.fill || '#eab308';
  if (shape.type === 'connector' || shape.type === 'pen') return shape.stroke || '#0891b2';
  if ('stroke' in shape && typeof shape.stroke === 'string') return shape.stroke;
  return '#2563eb';
}

export function BoardEmbedNodeView({ node }: NodeViewProps) {
  const ctx = useAppContext();
  const navigate = useNavigate();
  const { getToken, isSignedIn } = useAppAuth();
  const boardId = String(node.attrs.boardId || '');
  const boardName = String(node.attrs.name || ctx.t.appTitle);
  const updatedAt = String(node.attrs.updatedAt || '');
  const isCurrentOpenBoard = Boolean(boardId && ctx.snapshot.boardId === boardId);

  const endpoint = ctx.apiEndpoint?.replace(/\/$/, '');
  const boardQuery = useQuery({
    queryKey: ['embedded-board-node', endpoint, boardId],
    enabled: Boolean(endpoint && boardId && !isCurrentOpenBoard && isSignedIn),
    staleTime: 30_000,
    queryFn: async () => {
      if (!endpoint || !boardId) return null;
      const token = ctx.workspaceId !== 'default' ? await getToken({ organizationId: ctx.workspaceId }) : await getToken();
      const res = await fetch(`${endpoint}/boards/${encodeURIComponent(boardId)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { snapshot?: unknown };
      return normalizeBoardSnapshot(data.snapshot, { boardId });
    },
  });

  const previewShapes = isCurrentOpenBoard ? ctx.shapes : (boardQuery.data?.shapes ?? []);
  const previewSvg = useMemo(() => {
    if (!previewShapes.length) return null;
    const items = previewShapes.map((shape) => {
      const rect = getBoardShapeRect(shape);
      return {
        id: shape.id,
        kind: shape.type === 'connector' || shape.type === 'pen' ? ('line' as const) : ('box' as const),
        x: rect.x,
        y: rect.y,
        width: Math.max(4, rect.width),
        height: Math.max(4, rect.height),
        color: shapePreviewColor(shape),
      };
    });
    const layout = createMinimapLayout(items, { x: -400, y: -250, width: 800, height: 500 });
    return { items, layout };
  }, [previewShapes]);

  return (
    <NodeViewWrapper
      as="section"
      data-board-embed=""
      contentEditable={false}
      className="my-4 grid grid-cols-[156px_minmax(0,1fr)_auto] items-center gap-4 rounded-xl border border-slate-200/90 bg-white p-3 shadow-xs transition-colors hover:border-[rgba(var(--theme-rgb),0.35)] dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="relative flex h-24 w-full items-center justify-center overflow-hidden rounded-lg border border-slate-200/60 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
        {previewSvg ? (
          <svg
            viewBox={`0 0 ${previewSvg.layout.width} ${previewSvg.layout.height}`}
            className="h-full w-full"
            aria-hidden="true"
          >
            {previewSvg.items.map((item) => {
              const p1 = worldToMinimap({ x: item.x, y: item.y }, previewSvg.layout);
              const p2 = worldToMinimap({ x: item.x + item.width, y: item.y + item.height }, previewSvg.layout);
              const x = Math.min(p1.x, p2.x);
              const y = Math.min(p1.y, p2.y);
              const w = Math.max(2, Math.abs(p2.x - p1.x));
              const h = Math.max(2, Math.abs(p2.y - p1.y));
              return (
                <rect
                  key={item.id}
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={1.5}
                  fill={item.color}
                  fillOpacity={0.35}
                  stroke={item.color}
                  strokeWidth={1}
                />
              );
            })}
          </svg>
        ) : (
          <PanelsTopLeft size={22} className="text-slate-400" />
        )}
      </div>

      <div className="grid min-w-0 gap-1">
        <strong className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{boardName}</strong>
        <span className="truncate text-xs text-slate-500">
          {previewShapes.length > 0 ? `${previewShapes.length} ${ctx.t.objects}` : updatedAt || ctx.t.searchBoard}
        </span>
      </div>

      {boardId ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 gap-1.5 text-xs"
          onClick={() => void navigate({ to: '/boards/$boardId', params: { boardId } })}
        >
          <ExternalLink size={13} />
          {ctx.t.openEmbeddedBoard}
        </Button>
      ) : null}
    </NodeViewWrapper>
  );
}
