import { isActiveDraftStatus } from '../../../shared/collaboration';
import type { BoardLayoutCheckReport } from '../../../shared/boardLayout';
import { checkBoardLayout, LayoutTargetNotFoundError } from '../../lib/boardLayoutCheck';
import {
  PreviewTargetNotFoundError,
  renderBoardPreview,
  type BoardPreviewBBox,
  type BoardPreviewTheme,
} from '../../lib/boardPreviewRender';
import type { BoardShape } from '../../../src/types';
import { logger } from '../../logger';
import { resolveMcpBoardOrDraftShapes } from './access';
import { type McpToolContext, type McpToolArgs, type McpTool, toolSuccess, toolError } from './tool';

export const inspectionTools = [
  {
    name: 'check_board_layout',
    description:
      'Inspect a live board or draft with the deterministic layout check engine to detect node_overlap, text_overflow, frame_out_of_bounds, dangling_connector, and extreme_aspect_ratio issues with actionable fix suggestions.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Target board ID.' },
        draftId: { type: 'string', description: 'Optional draft ID to inspect instead of the live board.' },
        boardOwnerId: { type: 'string', description: 'Optional board owner/org ID for shared cross-org boards.' },
        frameId: { type: 'string', description: 'Optional frame ID to scope inspection to a specific frame.' },
      },
      required: ['boardId'],
    },
    execute: checkBoardLayoutTool,
  },
  {
    name: 'render_board_preview',
    description:
      'Render a deterministic headless SVG-to-PNG preview (max 1280x800, zero external network fetches) of a live board or isolated draft so multimodal agents can visually inspect layout, hierarchy, and connector routing.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Board ID to render.' },
        draftId: {
          type: 'string',
          description: 'Optional isolated draft ID to preview instead of the live board.',
        },
        boardOwnerId: {
          type: 'string',
          description: 'Optional board owner user ID for cross-workspace shared boards.',
        },
        frameId: {
          type: 'string',
          description: 'Optional Frame shape ID to focus-crop the preview around.',
        },
        bbox: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
          },
          required: ['x', 'y', 'width', 'height'],
          description: 'Optional world-coordinate bounding box crop.',
        },
        theme: {
          type: 'string',
          enum: ['light', 'dark'],
          description: 'Preview background theme (default: light).',
        },
      },
      required: ['boardId'],
    },
    execute: renderBoardPreviewTool,
  },
] as const satisfies readonly McpTool[];

async function checkBoardLayoutTool({ backend, scope, rbac }: McpToolContext, args: McpToolArgs) {
  const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
  if (!rawBoardId) return toolError('boardId is required');
  const draftId =
    typeof args.draftId === 'string' && args.draftId.trim() ? args.draftId.trim() : undefined;
  const requestedOwnerId =
    typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
      ? args.boardOwnerId.trim()
      : undefined;

  let frameId: string | undefined;
  if (args.frameId !== undefined) {
    if (typeof args.frameId !== 'string' || !args.frameId.trim()) {
      return toolError('frameId must be a non-empty string when provided');
    }
    frameId = args.frameId.trim();
  }

  const resolved = await resolveMcpBoardOrDraftShapes({
    scope,
    boardId: rawBoardId,
    draftId,
    boardOwnerId: requestedOwnerId,
    deps: { backend, rbac },
  });
  if (!resolved.ok) return toolError(resolved.error);

  let report: BoardLayoutCheckReport;
  try {
    report = checkBoardLayout(resolved.shapes, frameId !== undefined ? { frameId } : {});
  } catch (err) {
    if (err instanceof LayoutTargetNotFoundError) {
      return toolError(err.message);
    }
    logger.warn({ err, boardId: resolved.boardId, draftId }, 'Failed to run MCP check_board_layout');
    return toolError(
      `Failed to check board layout: ${err instanceof Error ? err.message : 'unexpected layout check error'}`,
    );
  }

  if (
    !frameId &&
    resolved.draft &&
    resolved.canEdit &&
    isActiveDraftStatus(resolved.draft.status)
  ) {
    await rbac.draftService.updateDraft(
      resolved.boardOwnerId,
      resolved.boardId,
      resolved.draft.draftId,
      { layoutReport: report },
      resolved.rlsCtx,
    );
  }

  return toolSuccess({
    ...report,
    boardId: resolved.boardId,
    boardOwnerId: resolved.boardOwnerId,
    ...(resolved.draft ? { draftId: resolved.draft.draftId } : {}),
    ...(frameId ? { frameId } : {}),
  });
}

async function renderBoardPreviewTool({ backend, scope, rbac }: McpToolContext, args: McpToolArgs) {
  const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
  if (!rawBoardId) return toolError('boardId is required');

  const draftId =
    typeof args.draftId === 'string' && args.draftId.trim() ? args.draftId.trim() : undefined;
  const requestedOwnerId =
    typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
      ? args.boardOwnerId.trim()
      : undefined;
  const frameId =
    typeof args.frameId === 'string' && args.frameId.trim() ? args.frameId.trim() : undefined;

  let resolvedTheme: BoardPreviewTheme = 'light';
  if (args.theme !== undefined) {
    if (args.theme !== 'light' && args.theme !== 'dark') {
      return toolError('theme must be "light" or "dark"');
    }
    resolvedTheme = args.theme;
  }

  let parsedBBox: BoardPreviewBBox | undefined;
  if (args.bbox !== undefined) {
    if (!args.bbox || typeof args.bbox !== 'object' || Array.isArray(args.bbox)) {
      return toolError(
        'bbox must be an object with finite numeric properties { x, y, width, height } and width > 0, height > 0',
      );
    }
    const candidate = args.bbox as Record<string, unknown>;
    const x = candidate.x;
    const y = candidate.y;
    const width = candidate.width;
    const height = candidate.height;
    if (
      typeof x !== 'number' ||
      !Number.isFinite(x) ||
      typeof y !== 'number' ||
      !Number.isFinite(y) ||
      typeof width !== 'number' ||
      !Number.isFinite(width) ||
      typeof height !== 'number' ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      return toolError(
        'bbox must have finite numeric x, y, width, height with width > 0 and height > 0',
      );
    }
    parsedBBox = { x, y, width, height };
  }

  const resolved = await resolveMcpBoardOrDraftShapes({
    scope,
    boardId: rawBoardId,
    draftId,
    boardOwnerId: requestedOwnerId,
    deps: { backend, rbac },
  });
  if (!resolved.ok) return toolError(resolved.error);

  try {
    const preview = await renderBoardPreview(resolved.shapes as BoardShape[], {
      frameId,
      bbox: parsedBBox,
      theme: resolvedTheme,
    });

    const resolvedDraftId = resolved.draft?.draftId;
    return {
      content: [
        {
          type: 'image',
          data: preview.pngBase64,
          mimeType: 'image/png',
        },
        {
          type: 'text',
          text: JSON.stringify(
            {
              boardId: resolved.boardId,
              draftId: resolvedDraftId ?? null,
              width: preview.width,
              height: preview.height,
              shapeCount: preview.shapeCount,
              croppedBy: preview.croppedBy,
              theme: resolvedTheme,
            },
            null,
            2,
          ),
        },
      ],
    };
  } catch (err) {
    if (err instanceof PreviewTargetNotFoundError) {
      return toolError(err.message);
    }
    logger.warn({ err, boardId: resolved.boardId, draftId }, 'Failed to render MCP board preview');
    return toolError(
      `Failed to render board preview: ${err instanceof Error ? err.message : 'unexpected render error'}`,
    );
  }
}
