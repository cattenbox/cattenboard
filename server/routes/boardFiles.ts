import * as Sentry from '@sentry/bun';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import { db } from '../db/client';
import { withSystemRlsContext } from '../db/rls';
import { boardFiles } from '../db/schema';
import { logger } from '../logger';
import { getAuthScope } from '../lib/auth';
import { normalizeBoardId } from '../lib/validation';
import { deleteAsset, isStorageEnabled, publicUrl, uploadAsset } from '../storage';
import {
  BOARD_FILE_IMMUTABLE_CACHE,
  boardFileStorageKey,
  createBoardFileId,
  decodeBoardFileDataUrl,
  isBoardFileId,
  isBoardFileOwnerId,
  serializeBoardFile,
} from '../boardFiles';

export type BoardFilesRoutesDeps = {
  authenticate?: typeof getAuthScope;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
};

const fileSummaryColumns = {
  fileId: boardFiles.fileId,
  mimeType: boardFiles.mimeType,
  byteSize: boardFiles.byteSize,
  storageKey: boardFiles.storageKey,
};

const notFound = (context: Context) => context.json({ error: 'Not found' }, 404);

async function findBySha256(ownerId: string, sha256: string) {
  const [existing] = await db
    .select(fileSummaryColumns)
    .from(boardFiles)
    .where(and(eq(boardFiles.ownerId, ownerId), eq(boardFiles.sha256, sha256)))
    .limit(1);
  return existing;
}

export function createBoardFilesRoutes(deps: BoardFilesRoutesDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const router = new Hono();

  router.post('/board-files', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        dataUrl?: unknown;
        workspaceId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };
      const rawBoardId = typeof body.boardId === 'string' ? body.boardId.trim() : '';
      const requestedOwnerId =
        typeof body.boardOwnerId === 'string' && body.boardOwnerId.trim()
          ? body.boardOwnerId.trim()
          : typeof body.ownerId === 'string' && body.ownerId.trim()
            ? body.ownerId.trim()
            : (
                context.req.query('owner') ??
                context.req.query('boardOwnerId') ??
                context.req.header('x-board-owner-id') ??
                ''
              ).trim() || undefined;
      const shareToken =
        typeof body.shareToken === 'string' && body.shareToken.trim()
          ? body.shareToken.trim()
          : (context.req.query('share') ?? context.req.query('shareToken') ?? context.req.header('x-share-token') ?? '').trim() || undefined;
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      let ownerId = auth.scope.dataOwnerId;
      if (rawBoardId || isCrossTarget) {
        if (!rawBoardId) {
          return context.json({ error: 'boardId is required for shared board uploads' }, 400);
        }
        const access = await resolveAccess({
          boardId: normalizeBoardId(rawBoardId),
          actor: auth.scope,
          requestedOwnerId,
          shareToken,
        });
        if (!access.ok) {
          return context.json({ error: access.error, code: access.code }, access.status);
        }
        if (!canPerformBoardAction(access.role, 'edit')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        ownerId = access.boardOwnerId;
      }

      const decoded = decodeBoardFileDataUrl(body.dataUrl);
      if (!decoded.ok) return context.json({ error: decoded.error }, decoded.error === 'file_too_large' ? 413 : 400);

      const { bytes, mimeType, extension, sha256 } = decoded.file;

      const existing = await findBySha256(ownerId, sha256);
      if (existing) return context.json(serializeBoardFile(existing, ownerId, publicUrl));

      const fileId = createBoardFileId();
      // The extension comes from the sniffed/allowlisted type, never from the client.
      const storageKey = isStorageEnabled() ? boardFileStorageKey(ownerId, fileId, extension) : null;
      if (storageKey) await uploadAsset(storageKey, Buffer.from(bytes), mimeType, BOARD_FILE_IMMUTABLE_CACHE);

      const normalizedBoardId = rawBoardId ? normalizeBoardId(rawBoardId) : null;
      const inserted = await db
        .insert(boardFiles)
        .values({
          ownerId,
          boardId: normalizedBoardId,
          fileId,
          mimeType,
          byteSize: bytes.length,
          sha256,
          storageKey,
          data: storageKey ? null : Buffer.from(bytes),
        })
        .onConflictDoNothing({ target: [boardFiles.ownerId, boardFiles.sha256] })
        .returning(fileSummaryColumns);

      if (inserted[0]) return context.json(serializeBoardFile(inserted[0], ownerId, publicUrl));

      // A concurrent upload of the same bytes won the (owner_id, sha256) race.
      // Keeping a second copy would defeat dedupe, so save ours only if the row exists.
      if (storageKey) await deleteAsset(storageKey).catch((error) => logger.error(error));
      const winner = await findBySha256(ownerId, sha256);
      if (!winner) return context.json({ error: 'Failed to save board file' }, 500);
      return context.json(serializeBoardFile(winner, ownerId, publicUrl));
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to save board file' }, 500);
    }
  });

  // Public by design: shared boards render these images without a session, and
  // the PNG exporter needs a CORS-readable response. The 128-bit id is the secret.
  router.get('/board-files/:ownerId/:fileId', async (context) => {
    try {
      const ownerId = context.req.param('ownerId');
      const fileId = context.req.param('fileId');
      if (!isBoardFileOwnerId(ownerId) || !isBoardFileId(fileId)) return notFound(context);

      const loadFile = async (database: typeof db) => {
        const [row] = await database
          .select({ mimeType: boardFiles.mimeType, storageKey: boardFiles.storageKey, data: boardFiles.data })
          .from(boardFiles)
          .where(and(eq(boardFiles.ownerId, ownerId), eq(boardFiles.fileId, fileId)))
          .limit(1);
        return row;
      };
      const record =
        typeof (db as { transaction?: unknown }).transaction === 'function'
          ? await withSystemRlsContext((tx) => loadFile(tx as unknown as typeof db), db)
          : await loadFile(db);
      if (!record) return notFound(context);

      if (record.storageKey) {
        context.header('Cache-Control', 'public, max-age=86400');
        context.header('Access-Control-Allow-Origin', '*');
        return context.redirect(publicUrl(record.storageKey), 302);
      }

      if (!record.data) return notFound(context);
      return context.body(new Uint8Array(record.data), 200, {
        'Content-Type': record.mimeType,
        'Cache-Control': BOARD_FILE_IMMUTABLE_CACHE,
        'Access-Control-Allow-Origin': '*',
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load board file' }, 500);
    }
  });

  return router;
}

export const boardFilesRoutes = createBoardFilesRoutes();
