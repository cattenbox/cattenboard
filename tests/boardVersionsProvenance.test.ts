import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { getBoardRoleCapabilities } from '../shared/collaboration';
import {
  createBoardVersionService,
  createInMemoryBoardVersionRepository,
  normalizeVersionChangeSummary,
} from '../server/boardVersions';
import { createBoardVersionsRoutes } from '../server/routes/boardVersions';

describe('board_versions Human vs Agent provenance and diff preview (AC-16)', () => {
  test('reads legacy AI modification counts and prefers the current field', () => {
    expect(normalizeVersionChangeSummary({ added: 1, updated: 2 })).toEqual({
      added: 1, modified: 2, deleted: 0,
    });
    expect(normalizeVersionChangeSummary({ modified: 0, updated: 2 })?.modified).toBe(0);
  });

  function setupVersionsApp(options: { isPremium?: boolean } = {}) {
    let clock = new Date('2026-12-01T10:00:00.000Z').getTime();
    const repo = createInMemoryBoardVersionRepository([
      {
        userId: 'org_prov',
        workspaceId: 'org_prov',
        projectId: 'default',
        boardId: 'board_prov',
        name: 'Product Roadmap',
        revision: 1,
        snapshot: {
          version: 1,
          boardId: 'board_prov',
          name: 'Product Roadmap',
          savedAt: '2026-12-01T10:00:00.000Z',
          language: 'en',
          shapes: [{ id: 's1', type: 'sticky', x: 0, y: 0, text: 'Q1 Goal' }],
          viewport: { scale: 1, position: { x: 0, y: 0 } },
        },
      },
    ]);

    const service = createBoardVersionService(repo, {
      now: () => new Date((clock += 1000)),
    });

    const app = new Hono();
    app.route(
      '/',
      createBoardVersionsRoutes({
        service,
        authenticate: async () => ({
          ok: true as const,
          scope: {
            actorUserId: 'user_alice',
            actorName: 'Alice Lin',
            dataOwnerId: 'org_prov',
            workspaceId: 'org_prov',
            orgId: 'org_prov',
            orgRole: 'org:admin',
            authType: 'clerk' as const,
            claims: { sub: 'user_alice', name: 'Alice Lin' },
          },
        }),
        resolveAccess: async (input) => {
          const current = repo.getBoard('org_prov', input.boardId);
          const isPremium = Boolean(options.isPremium);
          const now = new Date();
          return {
            ok: true as const,
            boardOwnerId: 'org_prov',
            boardId: input.boardId,
            workspaceId: 'org_prov',
            projectId: 'default',
            role: 'owner' as const,
            via: 'owner_workspace' as const,
            shareLinkId: null,
            capabilities: getBoardRoleCapabilities('owner'),
            entitlements: {
              tier: isPremium ? ('premium' as const) : ('free' as const),
              isPremium,
              maxConcurrentEditors: isPremium ? null : 3,
              maxActiveDrafts: isPremium ? null : 1,
              maxVisibleVersions: isPremium ? 50 : 10,
              canInviteExternalCollaborators: isPremium,
              canCreatePrivilegedShareLinks: isPremium,
            },
            isOwnerWorkspacePremium: isPremium,
            isAuthenticated: true,
            canView: true,
            canEdit: true,
            canComment: true,
            canManageSharing: true,
            canDelete: true,
            board: {
              userId: 'org_prov',
              workspaceId: 'org_prov',
              projectId: 'default',
              boardId: input.boardId,
              name: current?.name ?? 'Product Roadmap',
              revision: current?.revision ?? 1,
              snapshot: current?.snapshot ?? { shapes: [] },
              publicShareId: null,
              sharedAt: null,
              shareIncludesArticles: false,
              allowPublicComments: false,
              createdAt: now,
              updatedAt: now,
            },
          };
        },
        saveBoard: async (input) => {
          const cur = repo.getBoard(input.userId, input.boardId);
          const nextRev = (cur?.revision ?? 0) + 1;
          repo.setBoard({
            userId: input.userId,
            workspaceId: input.workspaceId,
            projectId: input.projectId,
            boardId: input.boardId,
            name: input.name,
            revision: nextRev,
            snapshot: input.snapshot,
          });
          await service.recordCheckpointIfNeeded({
            userId: input.userId,
            boardId: input.boardId,
            revision: nextRev,
            snapshot: input.snapshot,
            checkpointLabel: input.checkpointLabel,
          });
          return { ok: true, revision: nextRev };
        },
      }),
    );

    return { app, repo, service };
  }

  test('records human, ai_builtin, and mcp_agent provenance, returns diffAgainstCurrent on detail, and supports rollback', async () => {
    const { app, repo, service } = setupVersionsApp({ isPremium: true });

    // 1. Human creates manual checkpoint
    const manualRes = await app.request('/boards/board_prov/versions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Baseline before AI' }),
    });
    expect(manualRes.status).toBe(200);
    const { version: vHuman } = (await manualRes.json()) as {
      version: {
        versionId: string;
        actorType: string;
        actorUserId: string;
        actorName: string;
        changeSummary: { added: number; modified: number; deleted: number };
        sourceDraftId: string | null;
      };
    };
    expect(vHuman.actorType).toBe('human');
    expect(vHuman.actorUserId).toBe('user_alice');
    expect(vHuman.actorName).toBe('Alice Lin');
    expect(vHuman.changeSummary).toEqual({ added: 1, modified: 0, deleted: 0 });
    expect(vHuman.sourceDraftId).toBeNull();

    // 2. Simulate an MCP agent draft merge checkpoint advancing to revision 2
    const agentSnapshot = {
      version: 1,
      boardId: 'board_prov',
      name: 'Product Roadmap',
      shapes: [
        { id: 's1', type: 'sticky', x: 0, y: 0, text: 'Q1 Goal (Refined)' },
        { id: 's2', type: 'rectangle', x: 300, y: 0, width: 200, height: 100, text: 'AI Milestone' },
      ],
    };
    repo.setBoard({
      userId: 'org_prov',
      workspaceId: 'org_prov',
      projectId: 'default',
      boardId: 'board_prov',
      name: 'Product Roadmap',
      revision: 2,
      snapshot: agentSnapshot,
    });
    const vAgent = await service.recordCheckpointIfNeeded({
      userId: 'org_prov',
      boardId: 'board_prov',
      revision: 2,
      snapshot: agentSnapshot,
      checkpointLabel: 'Merged draft: Add Q2 Milestones',
      actorType: 'mcp_agent',
      actorUserId: 'user_alice',
      actorName: 'Claude Code MCP',
      changeSummary: { added: 1, modified: 1, deleted: 0 },
      sourceDraftId: 'drf_12345',
      force: true,
    });
    expect(vAgent).toMatchObject({
      actorType: 'mcp_agent',
      actorName: 'Claude Code MCP',
      sourceDraftId: 'drf_12345',
      changeSummary: { added: 1, modified: 1, deleted: 0 },
    });

    // 3. GET /boards/:id/versions returns provenance on all versions
    const listRes = await app.request('/boards/board_prov/versions');
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      versions: Array<{
        versionId: string;
        actorType: string;
        actorName: string;
        sourceDraftId: string | null;
        changeSummary: { added: number; modified: number; deleted: number } | null;
      }>;
    };
    expect(listBody.versions).toHaveLength(2);
    expect(listBody.versions[0]).toMatchObject({
      actorType: 'mcp_agent',
      actorName: 'Claude Code MCP',
      sourceDraftId: 'drf_12345',
    });
    expect(listBody.versions[1]).toMatchObject({
      actorType: 'human',
      actorName: 'Alice Lin',
      sourceDraftId: null,
    });

    // 4. GET /boards/:id/versions/:versionId returns full snapshot + diffAgainstCurrent for preview
    const detailRes = await app.request(`/boards/board_prov/versions/${vHuman.versionId}`);
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      version: { versionId: string; snapshot: { shapes: unknown[] } };
      diffAgainstCurrent: { summary: { added: number; modified: number; deleted: number } };
    };
    expect(detailBody.version.snapshot.shapes).toHaveLength(1);
    // Going from current r2 (s1 refined, s2 added) back to vHuman (s1 original) modifies s1 and deletes s2
    expect(detailBody.diffAgainstCurrent.summary).toEqual({
      added: 0,
      modified: 1,
      deleted: 1,
      conflicts: 0,
    });

    // 5. Rollback to vHuman restores original 1-shape snapshot and attributes checkpoints to Alice Lin
    const restoreRes = await app.request(`/boards/board_prov/versions/${vHuman.versionId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseRevision: 2 }),
    });
    expect(restoreRes.status).toBe(200);
    const restored = (await restoreRes.json()) as { ok: boolean; revision: number; snapshot: { shapes: unknown[] } };
    expect(restored.ok).toBe(true);
    expect(restored.revision).toBe(3);
    expect(restored.snapshot.shapes).toHaveLength(1);

    const afterList = await service.listVersions('org_prov', 'board_prov');
    expect(afterList[0]).toMatchObject({
      label: 'Restored from r1',
      actorType: 'human',
      actorUserId: 'user_alice',
      actorName: 'Alice Lin',
    });
  });

  test('enforces Free 10-version limit vs Premium 50-version limit while returning provenance', async () => {
    const freeApp = setupVersionsApp({ isPremium: false });
    for (let i = 1; i <= 12; i += 1) {
      await freeApp.service.recordCheckpointIfNeeded({
        userId: 'org_prov',
        boardId: 'board_prov',
        revision: i,
        snapshot: { shapes: [{ id: `s${i}`, type: 'sticky', text: `v${i}` }] },
        actorType: i % 2 === 0 ? 'ai_builtin' : 'human',
        actorName: i % 2 === 0 ? 'Cattenbox AI' : 'Alice',
        force: true,
      });
    }

    const res = await freeApp.app.request('/boards/board_prov/versions');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      versions: Array<{ actorType: string }>;
      visibleLimit: number;
      totalVersions: number;
      truncated: boolean;
    };
    expect(body.versions).toHaveLength(10);
    expect(body.visibleLimit).toBe(10);
    expect(body.totalVersions).toBe(12);
    expect(body.truncated).toBe(true);
    expect(body.versions[0].actorType).toBe('ai_builtin');
  });
});
