import * as Sentry from '@sentry/bun';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { canEditBoard, type BoardRole } from '../../shared/collaboration';
import { defaultBoardAccessService } from '../boardAccess';
import { db } from '../db/client';
import { assets } from '../db/schema';
import { isSafeAiInput } from '../aiSafety';
import type { AiJobService } from '../aiJobs';
import { isStorageEnabled, storageKeyForAsset, publicUrl, uploadAsset, deleteAsset } from '../storage';
import { moderatePrompt } from '../creem';
import { logger } from '../logger';
import { normalizeAssetId, isAssetInput } from '../lib/validation';
import { resolveAssetType } from '../assetTypes';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import { getOpenRouterModalities, readMessageContent } from '../lib/openRouter';
import { enforceAiUsageLimit, fetchOpenRouter } from '../lib/aiUsage';
import type { JobDispatcher } from '../jobs/dispatcher';
import { enqueueAsyncAiJob, isAsyncAiRequest } from './aiJobs';

export type AssetsRoutesDeps = {
  authenticate?: typeof getAuthScope;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
  aiJobService?: AiJobService;
  jobDispatcher?: JobDispatcher;
  moderate?: typeof moderatePrompt;
};

export function createAssetsRoutes(deps: AssetsRoutesDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const findDefaultRole =
    deps.findWorkspaceDefaultMemberRole ??
    defaultBoardAccessService.repo.findWorkspaceDefaultMemberRole;
  const router = new Hono();

  const requireWorkspaceEditor = async (
    authHeader?: string,
    options: { requireDirectWrite?: boolean } = {},
  ): Promise<{ ok: true; scope: AuthScope } | { ok: false; status: 401 | 403 | 503; error: string; code?: string }> => {
    const auth = await authenticate(authHeader);
    if (!auth.ok) return auth;
    const defaultRole = auth.scope.orgId
      ? await findDefaultRole(auth.scope.dataOwnerId, auth.scope.workspaceId)
      : ('owner' as BoardRole);
    const effectiveRole = resolveScopeDefaultBoardRole(auth.scope, defaultRole);
    if (!canEditBoard(effectiveRole)) {
      return { ok: false, status: 403, error: 'Forbidden', code: 'forbidden' };
    }
    if (
      options.requireDirectWrite &&
      auth.scope.authType === 'api_token' &&
      auth.scope.apiTokenAllowDirectWrite === false
    ) {
      return {
        ok: false,
        status: 403,
        error: 'Direct write is disabled for this API token',
        code: 'direct_write_disabled',
      };
    }
    return { ok: true, scope: auth.scope };
  };

  router.get('/assets', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) {
        return context.json({ error: auth.error }, auth.status);
      }
      const userId = auth.scope.dataOwnerId;

      const savedAssets = await db
        .select({
          assetId: assets.assetId,
          kind: assets.kind,
          name: assets.name,
          mimeType: assets.mimeType,
          dataUrl: assets.dataUrl,
          storageKey: assets.storageKey,
          prompt: assets.prompt,
          createdAt: assets.createdAt,
          updatedAt: assets.updatedAt,
        })
        .from(assets)
        .where(eq(assets.userId, userId))
        .orderBy(desc(assets.updatedAt));

      return context.json({
        assets: savedAssets.map((asset) => ({
          ...asset,
          url: asset.storageKey ? publicUrl(asset.storageKey) : asset.dataUrl,
        })),
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list assets' }, 500);
    }
  });

  router.post('/assets', async (context) => {
    try {
      const auth = await requireWorkspaceEditor(context.req.header('authorization'), {
        requireDirectWrite: true,
      });
      if (!auth.ok) {
        return context.json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status);
      }
      const userId = auth.scope.dataOwnerId;

      const body = (await context.req.json()) as { asset?: unknown };
      if (!isAssetInput(body.asset)) {
        return context.json({ error: 'Invalid asset' }, 400);
      }

      const assetType = resolveAssetType(body.asset.dataUrl, { kind: body.asset.kind, mimeType: body.asset.mimeType });
      if (!assetType) {
        return context.json({ error: 'unsupported_asset_type' }, 400);
      }

      const now = new Date();
      const assetId = normalizeAssetId(body.asset.assetId || `asset-${randomUUID()}`);

      let storageKey: string | null = null;
      let dataUrlToStore = body.asset.dataUrl;

      if (isStorageEnabled()) {
        storageKey = storageKeyForAsset(userId, assetId, assetType.extension);
        const base64Data = body.asset.dataUrl.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(base64Data, 'base64');
        await uploadAsset(storageKey, buffer, assetType.mimeType);
        dataUrlToStore = '';
      }

      await db
        .insert(assets)
        .values({
          userId,
          assetId,
          kind: body.asset.kind,
          name: body.asset.name.trim(),
          mimeType: assetType.mimeType,
          dataUrl: dataUrlToStore,
          storageKey,
          prompt: body.asset.prompt?.trim() || null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [assets.userId, assets.assetId],
          set: {
            kind: body.asset.kind,
            name: body.asset.name.trim(),
            mimeType: assetType.mimeType,
            dataUrl: dataUrlToStore,
            storageKey,
            prompt: body.asset.prompt?.trim() || null,
            updatedAt: now,
          },
        });

      return context.json({
        ok: true,
        assetId,
        asset: {
          assetId,
          kind: body.asset.kind,
          name: body.asset.name.trim(),
          mimeType: assetType.mimeType,
          dataUrl: dataUrlToStore,
          url: storageKey ? publicUrl(storageKey) : body.asset.dataUrl,
          prompt: body.asset.prompt?.trim() || null,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to save asset' }, 500);
    }
  });

  router.delete('/assets/:assetId', async (context) => {
    try {
      const auth = await requireWorkspaceEditor(context.req.header('authorization'), {
        requireDirectWrite: true,
      });
      if (!auth.ok) {
        return context.json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status);
      }
      const userId = auth.scope.dataOwnerId;

      const assetId = normalizeAssetId(context.req.param('assetId'));

      const [existing] = await db
        .select({ storageKey: assets.storageKey })
        .from(assets)
        .where(and(eq(assets.userId, userId), eq(assets.assetId, assetId)))
        .limit(1);

      await db.delete(assets).where(and(eq(assets.userId, userId), eq(assets.assetId, assetId)));

      if (isStorageEnabled() && existing?.storageKey) {
        await deleteAsset(existing.storageKey).catch((e) => logger.error(e));
      }

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete asset' }, 500);
    }
  });

  router.post('/assets/optimize-prompt', async (context) => {
    try {
      const auth = await requireWorkspaceEditor(context.req.header('authorization'));
      if (!auth.ok) {
        return context.json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status);
      }
      const userId = auth.scope.dataOwnerId;

      if (!process.env.OPENROUTER_API_KEY) {
        return context.json({ error: 'OpenRouter API key is not configured' }, 400);
      }

      const body = (await context.req.json()) as { prompt?: unknown };
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

      if (!prompt) {
        return context.json({ error: 'Prompt is required' }, 400);
      }

      if (!isSafeAiInput(prompt)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      if ((await moderatePrompt(prompt)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      const usageLimitResponse = await enforceAiUsageLimit(context, userId);
      if (usageLimitResponse) return usageLimitResponse;

      const response = await fetchOpenRouter(context, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
          'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
        },
        body: JSON.stringify({
          model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
          messages: [
            {
              role: 'system',
              content:
                'Rewrite the user prompt into a concise, vivid image generation prompt. Preserve the original intent. Return only the improved prompt, no markdown, no explanation.',
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          stream: false,
        }),
      });

      if (!response.ok) {
        const message = await response.text();
        logger.error(message);
        return context.json({ error: 'Prompt optimization failed' }, 502);
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const optimizedPrompt = readMessageContent(data.choices?.[0]?.message?.content);

      if (!optimizedPrompt) {
        return context.json({ error: 'Prompt optimization returned no prompt' }, 502);
      }

      return context.json({ prompt: optimizedPrompt });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to optimize prompt' }, 500);
    }
  });

  router.post('/assets/generate-image', async (context) => {
    try {
      const auth = await requireWorkspaceEditor(context.req.header('authorization'));
      if (!auth.ok) {
        return context.json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status);
      }
      if (auth.scope.authType === 'api_token' && !auth.scope.apiTokenAllowDirectWrite) {
        return context.json(
          {
            error: 'API token requires allowDirectWrite for direct workspace creation',
            code: 'direct_write_disabled',
          },
          403,
        );
      }
      const userId = auth.scope.dataOwnerId;

      const body = (await context.req.json().catch(() => ({}))) as {
        prompt?: unknown;
        size?: unknown;
        async?: unknown;
        idempotencyKey?: unknown;
      };
      const asyncMode = isAsyncAiRequest(context, body);

      if (!asyncMode && !process.env.OPENROUTER_API_KEY) {
        return context.json({ error: 'OpenRouter API key is not configured' }, 400);
      }

      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const aspectRatio = body.size === '1024x1536' ? '2:3' : body.size === '1536x1024' ? '3:2' : '1:1';

      if (!prompt) {
        return context.json({ error: 'Prompt is required' }, 400);
      }

      if (!isSafeAiInput(prompt)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      const moderate = deps.moderate ?? moderatePrompt;
      if ((await moderate(prompt)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      if (asyncMode) {
        const size = typeof body.size === 'string' ? body.size : '1024x1024';
        return enqueueAsyncAiJob({
          context,
          scope: auth.scope,
          body,
          taskType: 'asset-generate-image',
          payload: {
            ownerId: userId,
            userId: auth.scope.actorUserId,
            workspaceId: auth.scope.workspaceId,
            projectId: 'default',
            boardId: null,
            boardOwnerId: null,
            prompt,
            size,
          },
          boardId: null,
          boardOwnerId: null,
          workspaceId: auth.scope.workspaceId,
          projectId: 'default',
          totalSteps: 3,
          inputSummary: prompt.slice(0, 200),
          stepArtifacts: { size },
          aiJobService: deps.aiJobService,
          jobDispatcher: deps.jobDispatcher,
        });
      }

      const usageLimitResponse = await enforceAiUsageLimit(context, userId);
      if (usageLimitResponse) return usageLimitResponse;

      const response = await fetchOpenRouter(context, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
          'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
        },
        body: JSON.stringify({
          model: process.env.OPENROUTER_IMAGE_MODEL || 'google/gemini-2.5-flash-image',
          messages: [
            {
              role: 'user',
              content: prompt,
            },
          ],
          modalities: getOpenRouterModalities(),
          image_config: {
            aspect_ratio: aspectRatio,
          },
          stream: false,
        }),
      });

      if (!response.ok) {
        const message = await response.text();
        logger.error(message);
        return context.json({ error: 'Image generation failed' }, 502);
      }

      const data = (await response.json()) as {
        choices?: Array<{
          message?: {
            images?: Array<{
              image_url?: {
                url?: string;
              };
              imageUrl?: {
                url?: string;
              };
            }>;
          };
        }>;
      };
      const dataUrl = data.choices?.[0]?.message?.images?.[0]?.image_url?.url || data.choices?.[0]?.message?.images?.[0]?.imageUrl?.url;

      const assetType = dataUrl ? resolveAssetType(dataUrl, { kind: 'image' }) : undefined;
      if (!dataUrl || !assetType) {
        return context.json({ error: 'Image generation returned no image' }, 502);
      }

      const now = new Date();
      const assetId = normalizeAssetId(`generated-${randomUUID()}`);
      const name = prompt.slice(0, 60) || 'Generated image';
      const mimeType = assetType.mimeType;

      let storageKey: string | null = null;
      let dataUrlToStore = dataUrl;

      if (isStorageEnabled()) {
        storageKey = storageKeyForAsset(userId, assetId, assetType.extension);
        const base64Data = dataUrl.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(base64Data, 'base64');
        await uploadAsset(storageKey, buffer, mimeType);
        dataUrlToStore = '';
      }

      await db.insert(assets).values({
        userId,
        assetId,
        kind: 'image',
        name,
        mimeType,
        dataUrl: dataUrlToStore,
        storageKey,
        prompt,
        updatedAt: now,
      });

      return context.json({
        asset: {
          assetId,
          kind: 'image',
          name,
          mimeType,
          dataUrl: storageKey ? '' : dataUrl,
          url: storageKey ? publicUrl(storageKey) : dataUrl,
          prompt,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to generate image' }, 500);
    }
  });

  return router;
}

export const assetsRoutes = createAssetsRoutes();
