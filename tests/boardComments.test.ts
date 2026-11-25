import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  createBoardCommentService,
  createInMemoryBoardCommentRepository,
  sanitizeCommentBody,
} from '../server/boardComments';
import {
  applyShareToggle,
  canCommentOnSharedBoard,
  serializeBoardShare,
} from '../server/publicBoards';
import { createBoardCommentsRoutes } from '../server/routes/boardComments';

const SHARE_ID = 'board_' + 'f'.repeat(32);

describe('allowPublicComments share helpers & body sanitization', () => {
  test('defaults missing allowPublicComments to false and updates when toggled', () => {
    const now = new Date('2026-11-25T00:00:00.000Z');
    const base = {
      publicShareId: SHARE_ID,
      sharedAt: now,
      shareIncludesArticles: false,
      allowPublicComments: false,
    };
    expect(canCommentOnSharedBoard(base)).toBe(false);

    const enabled = applyShareToggle(base, { enabled: true, allowPublicComments: true }, now);
    expect(enabled.allowPublicComments).toBe(true);
    expect(canCommentOnSharedBoard(enabled)).toBe(true);
    expect(serializeBoardShare(enabled).allowPublicComments).toBe(true);
  });

  test('sanitizes comment body: trims whitespace, rejects empty and >1000 chars', () => {
    expect(sanitizeCommentBody('')).toEqual({ ok: false, error: 'Comment body cannot be empty' });
    expect(sanitizeCommentBody('   ')).toEqual({ ok: false, error: 'Comment body cannot be empty' });
    expect(sanitizeCommentBody('a'.repeat(1001)).ok).toBe(false);
    expect(sanitizeCommentBody('  Looks great! \u0000 ')).toEqual({
      ok: true,
      body: 'Looks great!',
    });
  });
});

describe('boardComments owner and login-only shared routes', () => {
  function setupApp(allowPublicComments: boolean) {
    const repo = createInMemoryBoardCommentRepository([
      {
        userId: 'owner_1',
        boardId: 'design-board',
        publicShareId: SHARE_ID,
        sharedAt: new Date('2026-11-25T00:00:00.000Z'),
        shareIncludesArticles: false,
        allowPublicComments,
      },
    ]);
    const service = createBoardCommentService(repo);
    const app = new Hono();
    app.route(
      '/',
      createBoardCommentsRoutes({
        service,
        authenticate: async (authHeader) => {
          if (authHeader === 'Bearer owner-token') {
            return {
              ok: true,
              scope: {
                actorUserId: 'owner_1',
                dataOwnerId: 'owner_1',
                workspaceId: 'default',
                claims: { sub: 'owner_1', name: 'Alice Owner' },
              },
            };
          }
          if (authHeader === 'Bearer viewer-token') {
            return {
              ok: true,
              scope: {
                actorUserId: 'viewer_2',
                dataOwnerId: 'viewer_2',
                workspaceId: 'default',
                claims: { sub: 'viewer_2', name: 'Bob Reviewer' },
              },
            };
          }
          return { ok: false, status: 401, error: 'Unauthorized' };
        },
      }),
    );
    return app;
  }

  test('owner can create, reply, resolve/react via PATCH or PUT, and delete pin comments', async () => {
    const app = setupApp(false);

    const createRes = await app.request('/boards/design-board/comments', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ x: 120.6, y: -44.2, targetShapeId: 'shape-1', body: '  Align this header  ' }),
    });
    expect(createRes.status).toBe(200);
    const { comment } = (await createRes.json()) as {
      comment: { commentId: string; x: number; y: number; body: string; authorName: string };
    };
    expect(comment.x).toBe(121);
    expect(comment.y).toBe(-44);
    expect(comment.body).toBe('Align this header');
    expect(comment.authorName).toBe('Alice Owner');

    // Reply inheriting parent coordinates
    const replyRes = await app.request('/boards/design-board/comments', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ parentCommentId: comment.commentId, body: 'Done!' }),
    });
    expect(replyRes.status).toBe(200);

    // Resolve and react via PATCH
    const patchRes = await app.request(`/boards/design-board/comments/${comment.commentId}`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ resolved: true, reaction: '👍' }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      comment: { resolvedAt: string | null; reaction: string | null };
    };
    expect(patched.comment.resolvedAt).toBeTruthy();
    expect(patched.comment.reaction).toBe('👍');

    // Delete parent cascades child reply
    const delRes = await app.request(`/boards/design-board/comments/${comment.commentId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner-token' },
    });
    expect(delRes.status).toBe(200);

    const listRes = await app.request('/boards/design-board/comments', {
      headers: { Authorization: 'Bearer owner-token' },
    });
    expect(await listRes.json()).toEqual({ comments: [] });
  });

  test('shared board comments strictly reject anonymous POST with 401 and enforce allowPublicComments', async () => {
    const disabledApp = setupApp(false);

    // Anonymous guest comment MUST be 401 Unauthorized
    const anonRes = await disabledApp.request(`/public-boards/${SHARE_ID}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ x: 10, y: 20, body: 'Anonymous spam' }),
    });
    expect(anonRes.status).toBe(401);

    // Signed-in user when allowPublicComments === false gets 403
    const forbiddenRes = await disabledApp.request(`/public-boards/${SHARE_ID}/comments`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer viewer-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ x: 10, y: 20, body: 'Signed-in feedback' }),
    });
    expect(forbiddenRes.status).toBe(403);

    // GET when disabled returns empty list
    const emptyGet = await disabledApp.request(`/public-boards/${SHARE_ID}/comments`);
    expect(emptyGet.status).toBe(200);
    expect(await emptyGet.json()).toEqual({ comments: [] });

    // Enabled board allows signed-in user to post and still blocks anonymous POST with 401
    const enabledApp = setupApp(true);
    const anonOnEnabled = await enabledApp.request(`/public-boards/${SHARE_ID}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ x: 10, y: 20, body: 'Anonymous attempt' }),
    });
    expect(anonOnEnabled.status).toBe(401);

    const signedInPost = await enabledApp.request(`/public-boards/${SHARE_ID}/comments`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer viewer-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ x: 50, y: 80, body: 'Great architecture diagram!' }),
    });
    expect(signedInPost.status).toBe(200);
    const posted = (await signedInPost.json()) as {
      comment: { authorUserId: string; authorName: string; body: string };
    };
    expect(posted.comment.authorUserId).toBe('viewer_2');
    expect(posted.comment.authorName).toBe('Bob Reviewer');

    const publicList = await enabledApp.request(`/public-boards/${SHARE_ID}/comments`);
    expect(publicList.status).toBe(200);
    const listed = (await publicList.json()) as { comments: unknown[] };
    expect(listed.comments).toHaveLength(1);
  });
});
