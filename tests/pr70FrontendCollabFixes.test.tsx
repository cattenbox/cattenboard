import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as Y from 'yjs';
import { messages } from '../src/i18n';
import { sanitizeRedirectUrl } from '../src/components/AuthPanel';
import {
  buildLocalViewportPresence,
  computeFollowedViewportPosition,
  isCollaboratorSoleOwner,
  resolveNextTrappedFocus,
  UnsyncedRecoveryDialog,
} from '../src/components/collaboration';
import { createBoardFileClient } from '../src/features/board/boardFileClient';
import { createBoardSaveClient } from '../src/features/board/boardSaveClient';
import {
  BoardCollaborationStore,
  BunWebSocketProvider,
} from '../src/features/collaboration';
import {
  resolveCallerWorkspaceId,
  resolveRecoveryCopyWorkspaceScope,
  shouldFlushInsteadOfRestPut,
  shouldPreserveLocalShapesOn404,
  shouldSkipRemoteBoardLoad,
} from '../src/features/collaboration/boardLoadGuards';
import {
  createCollaborationApiClient,
  type SharedWithMeBoard,
} from '../src/features/collaboration/collaborationApi';
import { SharedWithMeBoardList } from '../src/features/home/components/SavedBoardList';
import {
  CollabFrameType,
  encodeControlFrame,
} from '../src/types/collaboration';

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = MockWebSocket.OPEN;
  binaryType = 'arraybuffer';
  sent: Uint8Array[] = [];
  failNextSend = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;

  constructor(public readonly url: string) {
    queueMicrotask(() => {
      this.onopen?.();
    });
  }

  send(data: ArrayBuffer | Uint8Array): void {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error('socket send failed');
    }
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.sent.push(bytes.slice());
  }

  close(code = 1000, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason });
  }

  receive(frame: Uint8Array): void {
    this.onmessage?.({ data: frame });
  }
}

describe('PR #70 P0 #6: New / Template / AI Generate / JSON Import board survival across route navigation', () => {
  test('shouldSkipRemoteBoardLoad skips GET /boards/:id for all pending local boards while allowing foreign/remote boards', () => {
    // Blank new board, template, AI generated, or JSON imported board navigating to /boards/$nextBoardId
    expect(
      shouldSkipRemoteBoardLoad({
        targetBoardId: 'new-board-1',
        pendingLocalBoardId: 'new-board-1',
        currentBoardId: 'new-board-1',
        collabSessionTarget: null,
      }),
    ).toBe(true);

    // Navigating to a shared board with explicit owner/share MUST NOT skip remote load
    expect(
      shouldSkipRemoteBoardLoad({
        targetBoardId: 'new-board-1',
        pendingLocalBoardId: 'new-board-1',
        currentBoardId: 'new-board-1',
        collabSessionTarget: null,
        nextOwnerId: 'org_A',
      }),
    ).toBe(false);

    // Navigating to a different existing board MUST load from server
    expect(
      shouldSkipRemoteBoardLoad({
        targetBoardId: 'existing-board-2',
        pendingLocalBoardId: 'new-board-1',
        currentBoardId: 'new-board-1',
        collabSessionTarget: null,
      }),
    ).toBe(false);
  });

  test('shouldPreserveLocalShapesOn404 preserves unsaved local shapes when 404 arrives before autosave', () => {
    expect(
      shouldPreserveLocalShapesOn404({
        targetBoardId: 'template-board-1',
        currentBoardId: 'template-board-1',
        pendingLocalBoardId: null,
        hasUnsavedLocalChanges: true,
        localShapeCount: 5,
      }),
    ).toBe(true);

    // Navigating directly via URL to an unknown nonexistent board with no local shapes returns false
    expect(
      shouldPreserveLocalShapesOn404({
        targetBoardId: 'unknown-board-99',
        currentBoardId: 'old-board-1',
        pendingLocalBoardId: null,
        hasUnsavedLocalChanges: false,
        localShapeCount: 3,
      }),
    ).toBe(false);
  });
});

describe('PR #70 P0 #5: Cross-org shared board auth, flush, & Shared with me list', () => {
  test('resolveCallerWorkspaceId keeps caller personal/org workspace isolated from foreign boardOwnerId', () => {
    expect(resolveCallerWorkspaceId(true, null, 'org_FOREIGN')).toBe('default');
    expect(resolveCallerWorkspaceId(true, 'org_B', 'org_A')).toBe('org_B');
    expect(resolveCallerWorkspaceId(false, null, 'default')).toBe('default');
  });

  test('collaborationApi passes boardOwnerId, X-Share-Token, and flushBoard without sending foreign X-Workspace-Id', async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: Record<string, unknown> | null }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      });
      return new Response(JSON.stringify({ ok: true, revision: 7 }), { status: 200 });
    }) as typeof fetch;

    const client = createCollaborationApiClient({
      apiEndpoint: 'https://app.test/api',
      getToken: async () => 'jwt_org_B',
      fetchImpl: mockFetch,
    });

    await client.requestWsTicket('board_1', {
      boardOwnerId: 'org_A',
      workspaceId: 'org_B',
      shareToken: 'sh_editor_token',
    });
    await client.flushBoard('board_1', {
      boardOwnerId: 'org_A',
      workspaceId: 'org_B',
      shareToken: 'sh_editor_token',
    });

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://app.test/api/boards/board_1/ws-ticket');
    expect(calls[0].headers.get('x-share-token')).toBe('sh_editor_token');
    expect(calls[0].headers.get('x-workspace-id')).toBeNull();
    expect(calls[0].body?.boardOwnerId).toBe('org_A');
    expect(calls[0].body?.workspaceId).toBe('org_B');

    expect(calls[1].url).toBe('https://app.test/api/boards/board_1/flush');
    expect(calls[1].method).toBe('POST');
    expect(calls[1].headers.get('x-share-token')).toBe('sh_editor_token');
    expect(calls[1].body?.boardOwnerId).toBe('org_A');
    expect(calls[1].body?.workspaceId).toBe('org_B');
  });

  test('boardSaveClient and boardFileClient pass boardOwnerId & X-Share-Token without foreign workspace pollution', async () => {
    const saveCalls: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const saveClient = createBoardSaveClient((async (input: RequestInfo | URL, init?: RequestInit) => {
      saveCalls.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ ok: true, revision: 3 }), { status: 200 });
    }) as typeof fetch);

    await saveClient.save({
      endpoint: 'https://app.test/api',
      snapshot: {
        version: 1,
        boardId: 'board_shared',
        workspaceId: 'org_A',
        projectId: 'default',
        name: 'Shared',
        savedAt: '2026-12-01T00:00:00.000Z',
        language: 'en',
        shapes: [],
        viewport: { scale: 1, position: { x: 0, y: 0 } },
      },
      getToken: async () => 'jwt_personal',
      boardOwnerId: 'org_A',
      shareToken: 'sh_tok',
      workspaceId: 'default',
    });

    expect(saveCalls[0].url).toBe('https://app.test/api/boards/board_shared?owner=org_A');
    expect(saveCalls[0].headers.get('x-share-token')).toBe('sh_tok');
    expect(saveCalls[0].body.boardOwnerId).toBe('org_A');
    expect(saveCalls[0].body.workspaceId).toBe('default');

    // Personal copy save (workspaceId: null) omits workspaceId so personal user never triggers org 403
    await saveClient.save({
      endpoint: 'https://app.test/api',
      snapshot: {
        version: 1,
        boardId: 'copy_1',
        projectId: 'default',
        name: 'Copy',
        savedAt: '2026-12-01T00:00:00.000Z',
        language: 'en',
        shapes: [],
        viewport: { scale: 1, position: { x: 0, y: 0 } },
      },
      getToken: async () => 'jwt_personal',
      force: true,
      workspaceId: null,
    });
    expect('workspaceId' in saveCalls[1].body).toBe(false);

    // boardFileClient upload with cross-org boardId, boardOwnerId, shareToken
    const fileCalls: Array<{ headers: Headers; body: Record<string, unknown> }> = [];
    const fileClient = createBoardFileClient((async (_input: RequestInfo | URL, init?: RequestInit) => {
      fileCalls.push({
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({ fileId: 'f1', url: '/board-files/org_A/f1', mimeType: 'image/png', byteSize: 42 }),
        { status: 200 },
      );
    }) as typeof fetch);

    await fileClient.upload({
      endpoint: 'https://app.test/api',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      workspaceId: 'default',
      ownerId: 'org_A',
      boardId: 'board_shared',
      boardOwnerId: 'org_A',
      shareToken: 'sh_tok',
      getToken: async () => 'jwt_personal',
    });

    expect(fileCalls[0].headers.get('x-share-token')).toBe('sh_tok');
    expect(fileCalls[0].headers.get('x-workspace-id')).toBeNull();
    expect(fileCalls[0].body.boardId).toBe('board_shared');
    expect(fileCalls[0].body.boardOwnerId).toBe('org_A');
    expect(fileCalls[0].body.workspaceId).toBe('default');
  });

  test('SharedWithMeBoardList renders shared boards with role badges and owner attributes', () => {
    const sharedBoards: SharedWithMeBoard[] = [
      {
        boardId: 'b_ext_1',
        boardOwnerId: 'org_A',
        name: 'Org A Roadmap',
        role: 'editor',
        status: 'active',
        memberId: 'm1',
        invitedAt: '2026-12-01T00:00:00.000Z',
        acceptedAt: '2026-12-01T01:00:00.000Z',
        updatedAt: '2026-12-01T02:00:00.000Z',
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(SharedWithMeBoardList, {
        boards: sharedBoards,
        viewMode: 'cards',
        t: messages.en,
      }),
    );

    expect(html).toContain('Shared with me');
    expect(html).toContain('Org A Roadmap');
    expect(html).toContain('data-board-owner-id="org_A"');
    expect(html).toContain(messages.en.collabRoleEditor);
  });
});

describe('PR #70 P0 #8 & P1 #5: Flush vs REST PUT, WS revision tracking, overflow promotion & recovery', () => {
  test('shouldFlushInsteadOfRestPut avoids stale REST PUT 409 in connected live collaboration', () => {
    expect(
      shouldFlushInsteadOfRestPut({
        remoteSyncActive: true,
        wsStatus: 'connected',
        isPersistedOnServer: true,
      }),
    ).toBe(true);

    expect(
      shouldFlushInsteadOfRestPut({
        remoteSyncActive: true,
        wsStatus: 'connected',
        isPersistedOnServer: false,
      }),
    ).toBe(false);

    expect(
      shouldFlushInsteadOfRestPut({
        remoteSyncActive: false,
        wsStatus: 'connected',
        isPersistedOnServer: true,
      }),
    ).toBe(false);
  });

  test('BunWebSocketProvider tracks board_saved revision, guards failed sendBinary, flushes overflow->editing diff, and exports unsynced articles', async () => {
    const store = new BoardCollaborationStore();
    const revisions: Array<{ rev: number; boardId: string }> = [];
    const revokedNotices: Array<{ hasUnsyncedChanges: boolean; unsyncedCount: number }> = [];
    let createdWs: MockWebSocket | null = null;

    class CapturingWs extends MockWebSocket {
      constructor(url: string) {
        super(url);
        createdWs = this;
      }
    }

    const provider = new BunWebSocketProvider({
      boardId: 'board_rt',
      store,
      apiEndpoint: 'https://app.test/api',
      getToken: async () => 'jwt_1',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            ticket: 'tk_1',
            ticketId: 'tkid_1',
            wsPath: '/api/ws/boards/board_rt?ticket=tk_1',
            boardId: 'board_rt',
            boardOwnerId: 'org_A',
            role: 'editor',
            via: 'explicit_member',
            shareLinkId: null,
            isAuthenticated: true,
            entitlements: {
              tier: 'free',
              isPremium: false,
              maxConcurrentEditors: 3,
              maxActiveDrafts: 1,
              maxVisibleVersions: 10,
              canInviteExternalCollaborators: false,
              canCreatePrivilegedShareLinks: false,
            },
            issuedAt: Date.now(),
            expiresAt: Date.now() + 30_000,
          }),
          { status: 200 },
        )) as typeof fetch,
      WebSocketImpl: CapturingWs as unknown as typeof WebSocket,
      onBoardRevision: (rev, bId) => revisions.push({ rev, boardId: bId }),
      onAccessRevoked: (notice) =>
        revokedNotices.push({
          hasUnsyncedChanges: notice.hasUnsyncedChanges,
          unsyncedCount: notice.unsyncedCount,
        }),
    });

    provider.connect();
    await new Promise((r) => setTimeout(r, 15));
    expect(createdWs).not.toBeNull();

    // 1. session_ready with revision & readonly_overflow
    const sessionReadyFrame = encodeControlFrame({
      type: 'session_ready',
      boardId: 'board_rt',
      boardOwnerId: 'org_A',
      role: 'editor',
      seatMode: 'readonly_overflow',
      effectiveMode: 'readonly_overflow',
      seatCount: 3,
      seatLimit: 3,
      isPremium: false,
      revision: 12,
    } as never);
    createdWs!.receive(sessionReadyFrame);
    expect(revisions).toEqual([{ rev: 12, boardId: 'board_rt' }]);

    // 2. board_saved control frame updates known revision
    const boardSavedFrame = encodeControlFrame({
      type: 'board_saved',
      boardId: 'board_rt',
      revision: 15,
    } as never);
    createdWs!.receive(boardSavedFrame);
    expect(revisions).toEqual([
      { rev: 12, boardId: 'board_rt' },
      { rev: 15, boardId: 'board_rt' },
    ]);

    // 3. Open article channel and simulate offline/overflow edit before promotion
    const artHandle = provider.subscribeArticle('art_1');
    artHandle.doc.getText('title').insert(0, 'Offline Article');
    expect(artHandle.hasUnsyncedEdits()).toBe(true);
    expect(provider.hasUnsyncedArticleChanges()).toBe(true);

    // Also add an unsynced board edit by temporarily making store writable locally while overflow
    store.setPermissionState({ role: 'editor', effectiveMode: 'edit', readOnly: false });
    store.upsertShape({
      id: 'offline-rect',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 100,
      height: 60,
      fill: '#fff',
      stroke: '#000',
      strokeWidth: 2,
      opacity: 1,
    });
    expect(store.hasUnsyncedLocalChanges()).toBe(true);

    // 4. seat_status_changed promotes readonly_overflow -> editing: MUST flush BOTH board & article SyncStep1 + update!
    createdWs!.sent = [];
    createdWs!.receive(
      encodeControlFrame({
        type: 'seat_status_changed',
        seatMode: 'editing',
        effectiveMode: 'edit',
        seatCount: 2,
        seatLimit: 3,
        reason: 'seat_claimed',
      }),
    );

    const boardFrames = createdWs!.sent.filter((f) => f[0] === CollabFrameType.BOARD_SYNC);
    const articleFrames = createdWs!.sent.filter((f) => f[0] === CollabFrameType.ARTICLE_SYNC);
    expect(boardFrames.length).toBeGreaterThanOrEqual(2); // SyncStep1 + Update
    expect(articleFrames.length).toBeGreaterThanOrEqual(2); // SyncStep1 + Update
    expect(store.hasUnsyncedLocalChanges()).toBe(false);
    expect(artHandle.hasUnsyncedEdits()).toBe(false);

    // 5. Failed sendBinary MUST NOT mark store synced!
    createdWs!.failNextSend = true;
    store.updateShape('offline-rect', { x: 99 });
    expect(store.hasUnsyncedLocalChanges()).toBe(true);
    expect(provider.getState().unsyncedLocalEditCount).toBeGreaterThan(0);

    // 6. Unsynced article backup + access_revoked detection
    createdWs!.failNextSend = true;
    artHandle.doc.getText('title').insert(0, 'Draft: ');
    expect(artHandle.hasUnsyncedEdits()).toBe(true);
    const backup = provider.exportOpenArticlesBackup();
    expect(backup).toHaveLength(1);
    expect(backup[0].title).toBe('Draft: Offline Article');
    expect(backup[0].hasUnsyncedLocalEdits).toBe(true);

    createdWs!.receive(
      encodeControlFrame({
        type: 'access_revoked',
        reason: 'member_removed',
      }),
    );
    expect(revokedNotices).toHaveLength(1);
    expect(revokedNotices[0].hasUnsyncedChanges).toBe(true);
    expect(revokedNotices[0].unsyncedCount).toBeGreaterThanOrEqual(2);

    artHandle.unsubscribe();
    provider.destroy();
    store.destroy();
  });

  test('resolveRecoveryCopyWorkspaceScope avoids hardcoded default 403 for org users and personal users', () => {
    expect(resolveRecoveryCopyWorkspaceScope('org_B')).toBe('org_B');
    expect(resolveRecoveryCopyWorkspaceScope(null)).toBeNull();
    expect(resolveRecoveryCopyWorkspaceScope(undefined)).toBeNull();
    expect(resolveRecoveryCopyWorkspaceScope('default')).toBeNull();
  });

  test('UnsyncedRecoveryDialog exposes modal focus attributes and traps Tab/Shift+Tab cleanly', () => {
    const fakeEls = [{ id: 'btn1' }, { id: 'btn2' }, { id: 'btn3' }] as unknown as HTMLElement[];
    expect(resolveNextTrappedFocus(fakeEls, fakeEls[0], false)).toBe(fakeEls[1]);
    expect(resolveNextTrappedFocus(fakeEls, fakeEls[2], false)).toBe(fakeEls[0]);
    expect(resolveNextTrappedFocus(fakeEls, fakeEls[0], true)).toBe(fakeEls[2]);
    expect(resolveNextTrappedFocus(fakeEls, fakeEls[2], true)).toBe(fakeEls[1]);

    const html = renderToStaticMarkup(
      React.createElement(UnsyncedRecoveryDialog, {
        open: true,
        reason: 'revoked',
        boardName: 'Test Board',
        unsyncedChangeCount: 2,
        onExportJson: () => {},
        onSavePersonalCopy: () => {},
        onClose: () => {},
        t: messages.en,
      }),
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('tabindex="-1"');
  });
});

describe('PR #70 P2: Viewport follow center math, isSoleOwner, and AuthPanel redirect hardening', () => {
  test('viewport follow maps exact same canvas world center across different screen resolutions', () => {
    // Presenter on 1920x1080 viewing world center (400, 300) at scale 1.5:
    // position.x = 1920/2 - 400*1.5 = 960 - 600 = 360
    // position.y = 1080/2 - 300*1.5 = 540 - 450 = 90
    const vp = buildLocalViewportPresence({ x: 360, y: 90 }, 1.5, { width: 1920, height: 1080 });
    expect(vp.centerX).toBe(400);
    expect(vp.centerY).toBe(300);

    // Follower on 1280x720 screen follows presenter:
    const followed = computeFollowedViewportPosition(vp, { width: 1280, height: 720 });
    expect(followed.scale).toBe(1.5);
    // Follower's center in world space must equal (400, 300)!
    expect((1280 / 2 - followed.x) / followed.scale).toBe(400);
    expect((720 / 2 - followed.y) / followed.scale).toBe(300);

    // Also works when peer only sent x, y, scale, width, height (without explicit centerX/centerY)
    const followedFromDimensions = computeFollowedViewportPosition(
      { x: 360, y: 90, scale: 1.5, width: 1920, height: 1080 },
      { width: 1000, height: 600 },
    );
    expect((1000 / 2 - followedFromDimensions.x) / followedFromDimensions.scale).toBe(400);
    expect((600 / 2 - followedFromDimensions.y) / followedFromDimensions.scale).toBe(300);
  });

  test('isCollaboratorSoleOwner accounts for implicit board/workspace owner when collaborator is promoted to owner', () => {
    const promotedOwner = {
      role: 'owner' as const,
      memberUserId: 'user_external',
      boardOwnerId: 'org_A',
    };
    // Board owner `org_A` is an implicit owner -> promoted co-owner is NOT sole owner!
    expect(isCollaboratorSoleOwner(promotedOwner, [promotedOwner], 'org_A')).toBe(false);

    // If the board owner row itself is the ONLY explicit owner with no separate implicit owner -> IS sole owner
    const selfOwner = {
      role: 'owner' as const,
      memberUserId: 'user_root',
      boardOwnerId: 'user_root',
    };
    expect(isCollaboratorSoleOwner(selfOwner, [selfOwner], 'user_root')).toBe(true);
  });

  test('AuthPanel sanitizeRedirectUrl blocks backslash, protocol-relative, and control-char open redirects', () => {
    expect(sanitizeRedirectUrl('/\\evil.com')).toBe('/app');
    expect(sanitizeRedirectUrl('//evil.com')).toBe('/app');
    expect(sanitizeRedirectUrl('https://evil.com/phish')).toBe('/app');
    expect(sanitizeRedirectUrl('/boards/1\\evil')).toBe('/app');
    expect(sanitizeRedirectUrl('/boards/1\r\nLocation: https://evil.com')).toBe('/app');
    expect(sanitizeRedirectUrl('')).toBe('/app');
    expect(sanitizeRedirectUrl(undefined)).toBe('/app');
    expect(sanitizeRedirectUrl('/boards/abc?owner=org_1&share=sh_123')).toBe(
      '/boards/abc?owner=org_1&share=sh_123',
    );
  });
});
