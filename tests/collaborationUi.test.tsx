import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { messages } from '../src/i18n';
import type { BoardShape } from '../src/types';
import type { CollaboratorPresence } from '../src/types/collaboration';
import {
  buildShareLinkExpiryIso,
  CollaborationApiError,
  createCollaborationApiClient,
  detectShareLinkExpiryPreset,
  isUpgradeRequiredError,
  type BoardCollaboratorsResponse,
  type CollaborationEntitlements,
  type TieredShareLink,
} from '../src/features/collaboration/collaborationApi';
import {
  CollaborationShareModal,
  CollaboratorsAvatarStack,
  ConnectionStatusPill,
  getInitials,
  getShapeWorldBounds,
  isCursorIdle,
  ReadonlySeatBanner,
  RemoteCursorsOverlay,
  UnsyncedRecoveryDialog,
  ViewportFollowBanner,
  worldToScreen,
} from '../src/components/collaboration';
import { CollaboratorsPopoverList } from '../src/components/collaboration/CollaboratorsAvatarStack';

const FREE_ENTITLEMENTS: CollaborationEntitlements = {
  tier: 'free',
  isPremium: false,
  maxConcurrentEditors: 3,
  maxActiveDrafts: 1,
  maxVisibleVersions: 10,
  canInviteExternalCollaborators: false,
  canCreatePrivilegedShareLinks: false,
};

const PREMIUM_ENTITLEMENTS: CollaborationEntitlements = {
  tier: 'premium',
  isPremium: true,
  maxConcurrentEditors: null,
  maxActiveDrafts: null,
  maxVisibleVersions: 50,
  canInviteExternalCollaborators: true,
  canCreatePrivilegedShareLinks: true,
};

function makePresence(overrides: Partial<CollaboratorPresence> & { userId: string; displayName: string }): CollaboratorPresence {
  return {
    color: '#2563EB',
    role: 'editor',
    seatMode: 'editing',
    actorType: 'human',
    cursor: null,
    selectedShapeIds: [],
    viewport: null,
    ...overrides,
  };
}

function makeShareLink(overrides: Partial<TieredShareLink> & { role: TieredShareLink['role'] }): TieredShareLink {
  const token = `sh_${overrides.role.padEnd(32, '0').slice(0, 32)}`;
  return {
    linkId: `shl_${overrides.role}`,
    boardOwnerId: 'owner_1',
    boardId: 'board_1',
    shareToken: token,
    enabled: true,
    requireAuth: overrides.role !== 'viewer',
    includeArticles: false,
    expiresAt: null,
    revokedAt: null,
    createdBy: 'owner_1',
    createdAt: '2026-12-01T00:00:00.000Z',
    sharePath: `/share/${token}`,
    ...overrides,
  };
}

function findReactElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findReactElements(child, predicate, acc);
    return acc;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) acc.push(el);
    if (el.props && 'children' in el.props) {
      findReactElements(el.props.children as React.ReactNode, predicate, acc);
    }
  }
  return acc;
}

describe('i18n bilingual symmetry (AC-20)', () => {
  test('en and zh message dictionaries have 100% identical keys and non-empty values', () => {
    const enKeys = Object.keys(messages.en).sort();
    const zhKeys = Object.keys(messages.zh).sort();
    expect(zhKeys).toEqual(enKeys);

    const collabKeys = enKeys.filter((key) => key.startsWith('collab'));
    expect(collabKeys.length).toBeGreaterThanOrEqual(65);

    for (const key of collabKeys) {
      const enVal = (messages.en as Record<string, unknown>)[key];
      const zhVal = (messages.zh as Record<string, unknown>)[key];
      expect(typeof zhVal).toBe(typeof enVal);

      if (typeof enVal === 'string' && typeof zhVal === 'string') {
        expect(enVal.trim().length).toBeGreaterThan(0);
        expect(zhVal.trim().length).toBeGreaterThan(0);
      } else if (typeof enVal === 'function' && typeof zhVal === 'function') {
        const sampleArg = key.includes('Banner') && key.includes('Following')
          ? 'Alice'
          : key.includes('ExpiresOn')
            ? '2026-12-31'
            : 3;
        const enOut = (enVal as (arg: unknown) => string)(sampleArg);
        const zhOut = (zhVal as (arg: unknown) => string)(sampleArg);
        expect(enOut.trim().length).toBeGreaterThan(0);
        expect(zhOut.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe('collaborationApi typed REST client', () => {
  test('calls all collaboration & share-link endpoints with expected paths, auth headers, and payloads', async () => {
    const calls: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ url, method, auth: headers.get('authorization'), body });

      if (url.includes('/collaborators/mbr_1') && method === 'PATCH') {
        return new Response(
          JSON.stringify({
            collaborator: {
              memberId: 'mbr_1',
              boardOwnerId: 'owner_1',
              boardId: 'board_1',
              memberUserId: 'user_2',
              invitedEmail: 'bob@example.com',
              role: 'commenter',
              status: 'active',
              invitedBy: 'owner_1',
              acceptedAt: '2026-12-01T00:00:00.000Z',
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/collaborators/mbr_1') && method === 'DELETE') {
        return new Response(JSON.stringify({ ok: true, memberId: 'mbr_1' }), { status: 200 });
      }
      if (url.includes('/collaborators') && method === 'GET') {
        return new Response(
          JSON.stringify({
            boardId: 'board_1',
            boardOwnerId: 'owner_1',
            role: 'owner',
            entitlements: PREMIUM_ENTITLEMENTS,
            collaborators: [],
            shareLinks: { viewer: null, commenter: null, editor: null },
            shareLinksList: [],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/share-links/editor/reset') && method === 'POST') {
        return new Response(
          JSON.stringify({ shareLink: makeShareLink({ role: 'editor' }), previousLinkId: 'shl_old' }),
          { status: 200 },
        );
      }
      if (url.includes('/share-links') && method === 'PUT') {
        return new Response(
          JSON.stringify({ shareLink: makeShareLink({ role: 'viewer' }) }),
          { status: 200 },
        );
      }
      if (url.includes('/share-links/sh_abc/resolve')) {
        return new Response(
          JSON.stringify({
            ok: true,
            boardId: 'board_1',
            boardOwnerId: 'owner_1',
            boardName: 'Roadmap',
            role: 'viewer',
            linkId: 'shl_1',
            requiresAuth: false,
            includeArticles: false,
            expiresAt: null,
            authenticated: true,
            canAccess: true,
            redirectPath: '/boards/board_1?owner=owner_1&share=sh_abc',
          }),
          { status: 200 },
        );
      }
      if (url.includes('/ws-ticket') && method === 'POST') {
        return new Response(
          JSON.stringify({
            ticket: 'wst_123',
            ticketId: 'tid_123',
            wsPath: '/api/ws/boards/board_1?ticket=wst_123',
            boardId: 'board_1',
            boardOwnerId: 'owner_1',
            role: 'owner',
            via: 'owner_workspace',
            shareLinkId: null,
            isAuthenticated: true,
            entitlements: PREMIUM_ENTITLEMENTS,
            issuedAt: 1000,
            expiresAt: 31000,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const client = createCollaborationApiClient({
      apiEndpoint: 'https://app.cattenbox.dev/api/',
      getToken: async () => 'jwt_token_123',
      fetchImpl: mockFetch,
    });

    const listRes = await client.fetchCollaborators('board_1', { workspaceId: 'ws_1' });
    expect(listRes.entitlements.isPremium).toBe(true);

    const updated = await client.updateCollaboratorRole('board_1', 'mbr_1', {
      role: 'commenter',
      workspaceId: 'ws_1',
    });
    expect(updated.collaborator.role).toBe('commenter');

    const removed = await client.removeCollaborator('board_1', 'mbr_1', { workspaceId: 'ws_1' });
    expect(removed.ok).toBe(true);

    const linkRes = await client.updateShareLink('board_1', {
      role: 'viewer',
      enabled: true,
      workspaceId: 'ws_1',
    });
    expect(linkRes.shareLink?.role).toBe('viewer');

    const resetRes = await client.resetShareLink('board_1', 'editor', { workspaceId: 'ws_1' });
    expect(resetRes.previousLinkId).toBe('shl_old');

    const resolved = await client.resolveShareLink('sh_abc');
    expect(resolved.canAccess).toBe(true);

    const ticket = await client.requestWsTicket('board_1', { workspaceId: 'ws_1' });
    expect(ticket.ticket).toBe('wst_123');

    expect(calls[0].url).toBe('https://app.cattenbox.dev/api/boards/board_1/collaborators?workspaceId=ws_1');
    expect(calls[0].auth).toBe('Bearer jwt_token_123');
    expect(calls[1].method).toBe('PATCH');
    expect(calls[2].method).toBe('DELETE');
    expect(calls[3].method).toBe('PUT');
    expect(calls[4].url).toBe('https://app.cattenbox.dev/api/boards/board_1/share-links/editor/reset');
    expect(calls[6].url).toBe('https://app.cattenbox.dev/api/boards/board_1/ws-ticket');
  });

  test('detects Free tier 402 upgrade_required error payload cleanly', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          error: 'Upgrade to Premium to invite external collaborators',
          code: 'upgrade_required',
          feature: 'external_collaborators',
          entitlements: FREE_ENTITLEMENTS,
        }),
        { status: 402 },
      )) as unknown as typeof fetch;

    const client = createCollaborationApiClient({
      apiEndpoint: '/api',
      getToken: async () => 'jwt_free',
      fetchImpl: mockFetch,
    });

    let caught: unknown = null;
    try {
      await client.inviteCollaborator('board_1', { email: 'guest@example.com', role: 'editor' });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CollaborationApiError);
    expect(isUpgradeRequiredError(caught)).toBe(true);
    if (isUpgradeRequiredError(caught)) {
      expect(caught.code).toBe('upgrade_required');
      expect(caught.feature).toBe('external_collaborators');
      expect(caught.entitlements?.canInviteExternalCollaborators).toBe(false);
    }
  });

  test('expiry preset helpers map 7d, 30d, and never accurately', () => {
    const base = new Date('2026-12-01T00:00:00.000Z');
    expect(buildShareLinkExpiryIso('never', base)).toBeNull();
    const iso7 = buildShareLinkExpiryIso('7d', base);
    const iso30 = buildShareLinkExpiryIso('30d', base);
    expect(iso7).toBe('2026-12-08T00:00:00.000Z');
    expect(iso30).toBe('2026-12-31T00:00:00.000Z');
    expect(detectShareLinkExpiryPreset(null, base)).toBe('never');
    expect(detectShareLinkExpiryPreset(iso7, base)).toBe('7d');
    expect(detectShareLinkExpiryPreset(iso30, base)).toBe('30d');
  });
});

describe('CollaboratorsAvatarStack (AC-05)', () => {
  const sixCollaborators: CollaboratorPresence[] = [
    makePresence({ userId: 'u1', displayName: 'Alice Chen', role: 'owner', color: '#2563EB' }),
    makePresence({ userId: 'u2', displayName: 'Bob Li', role: 'editor', color: '#047857' }),
    makePresence({ userId: 'u3', displayName: 'Claude MCP', role: 'editor', actorType: 'mcp_agent', color: '#7C3AED' }),
    makePresence({ userId: 'u4', displayName: 'Diana', role: 'commenter', color: '#B45309' }),
    makePresence({ userId: 'u5', displayName: 'Evan', role: 'viewer', color: '#DC2626' }),
    makePresence({ userId: 'u6', displayName: 'Fiona', role: 'editor', seatMode: 'readonly_overflow', color: '#0F766E' }),
  ];

  test('displays up to 4 avatars and collapses remaining members into +N pill', () => {
    const html = renderToStaticMarkup(
      <CollaboratorsAvatarStack
        collaborators={sixCollaborators}
        currentUserId="u1"
        onToggleFollow={() => {}}
        t={messages.en}
      />,
    );

    const avatarMatches = html.match(/data-slot="collaborator-avatar"/g) ?? [];
    expect(avatarMatches.length).toBe(4);
    expect(html).toContain('data-slot="collaborator-overflow-pill"');
    expect(html).toContain('+2');
  });

  test('renders popover with role badges, AI Agent badge, and triggers onToggleFollow for other members', () => {
    const htmlZh = renderToStaticMarkup(
      <CollaboratorsAvatarStack
        collaborators={sixCollaborators}
        currentUserId="u1"
        followingUserId="u2"
        defaultOpen
        onToggleFollow={() => {}}
        t={messages.zh}
      />,
    );

    expect(htmlZh).toContain('data-slot="collaborators-popover"');
    expect(htmlZh).toContain(messages.zh.collabRoleOwner);
    expect(htmlZh).toContain(messages.zh.collabRoleEditor);
    expect(htmlZh).toContain(messages.zh.collabRoleCommenter);
    expect(htmlZh).toContain(messages.zh.collabRoleViewer);
    expect(htmlZh).toContain('data-slot="ai-agent-badge"');
    expect(htmlZh).toContain(messages.zh.collabAiAgentBadge);
    expect(htmlZh).toContain(messages.zh.collabFollowingBadge);
    expect(htmlZh).toContain(messages.zh.collabYouBadge);

    // Directly verify click callback wiring on CollaboratorsPopoverList
    const toggledIds: string[] = [];
    const tree = CollaboratorsPopoverList({
      collaborators: sixCollaborators,
      currentUserId: 'u1',
      followingUserId: 'u2',
      onToggleFollow: (id) => toggledIds.push(id),
      popoverId: 'test-popover',
      t: messages.en,
    });

    const buttons = findReactElements(
      tree,
      (el) => el.type === 'button' && el.props['data-slot'] === 'collaborator-row',
    );
    // Self (u1) is rendered as non-clickable div; 5 other members are followable buttons
    expect(buttons.length).toBe(5);
    const bobButton = buttons.find((el) => el.props['data-user-id'] === 'u2');
    const agentButton = buttons.find((el) => el.props['data-user-id'] === 'u3');
    expect(bobButton?.props['aria-pressed']).toBe(true);
    expect(agentButton?.props['aria-pressed']).toBe(false);

    (bobButton?.props.onClick as () => void)();
    (agentButton?.props.onClick as () => void)();
    expect(toggledIds).toEqual(['u2', 'u3']);
    expect(getInitials('张小明')).toBe('张小');
    expect(getInitials('Alice Chen')).toBe('AC');
  });
});

describe('ViewportFollowBanner & ConnectionStatusPill (AC-05, AC-06)', () => {
  test('ViewportFollowBanner hides when idle and renders non-blocking border + exit capsule when following', () => {
    const empty = renderToStaticMarkup(
      <ViewportFollowBanner followedCollaborator={null} onStopFollowing={() => {}} t={messages.zh} />,
    );
    expect(empty).toBe('');

    const active = renderToStaticMarkup(
      <ViewportFollowBanner
        followedCollaborator={{
          userId: 'u2',
          displayName: '林设计师',
          color: '#047857',
          avatarUrl: null,
          actorType: 'human',
        }}
        onStopFollowing={() => {}}
        t={messages.zh}
      />,
    );

    expect(active).toContain('data-slot="viewport-follow-frame"');
    expect(active).toContain('pointer-events-none');
    expect(active).toContain('data-slot="viewport-follow-banner"');
    expect(active).toContain('正在跟随 林设计师');
    expect(active).toContain(messages.zh.collabClickOrEscToExit);
  });

  test('pending writes take precedence over the synced flash and compact mode exposes the status', () => {
    const pending = renderToStaticMarkup(
      <ConnectionStatusPill status="connected" pending showSyncedFlash t={messages.zh} />,
    );
    expect(pending).toContain('data-status="syncing"');
    expect(pending).toContain('正在同步');
    expect(pending).not.toContain('已同步');
    const offline = renderToStaticMarkup(
      <ConnectionStatusPill status="offline" pending compact t={messages.en} />,
    );
    expect(offline).toContain('data-status="offline"');
    expect(offline).toContain(messages.en.collabStatusOffline);
    expect(offline).not.toContain('edits are saved');
  });

  test('ConnectionStatusPill stays hidden when connected, shows amber warning on disconnect, and green Synced flash', () => {
    const hidden = renderToStaticMarkup(
      <ConnectionStatusPill status="connected" t={messages.zh} />,
    );
    expect(hidden).toBe('');

    const reconnecting = renderToStaticMarkup(
      <ConnectionStatusPill status="reconnecting" t={messages.zh} />,
    );
    expect(reconnecting).toContain('data-status="reconnecting"');
    expect(reconnecting).toContain('连接暂时中断，本地改动将在重连后自动同步');

    const synced = renderToStaticMarkup(
      <ConnectionStatusPill status="connected" showSyncedFlash t={messages.zh} />,
    );
    expect(synced).toContain('data-status="synced"');
    expect(synced).toContain('已同步');
  });
});

describe('RemoteCursorsOverlay (AC-05)', () => {
  test('projects world coordinates & selected shape bounds to screen overlay and fades idle cursors (>10s)', () => {
    const viewport = { x: 100, y: 50, scale: 2 };
    expect(worldToScreen({ x: 30, y: 20 }, viewport)).toEqual({ x: 160, y: 90 });

    const rectShape: BoardShape = {
      id: 'shape_rect',
      type: 'rectangle',
      x: 50,
      y: 40,
      width: 120,
      height: 80,
      fill: '#ffffff',
      stroke: '#171717',
      strokeWidth: 2,
      opacity: 1,
    };
    const penShape: BoardShape = {
      id: 'shape_pen',
      type: 'pen',
      points: [10, 20, 40, 60],
      stroke: '#2563EB',
      strokeWidth: 2,
    };

    expect(getShapeWorldBounds(rectShape)).toEqual({ x: 50, y: 40, width: 120, height: 80 });
    expect(getShapeWorldBounds(penShape)?.width).toBeGreaterThan(30);

    const now = 100_000;
    const activePresence = makePresence({
      userId: 'u_active',
      displayName: 'Active Alice',
      color: '#2563EB',
      cursor: { x: 25, y: 15, updatedAt: now - 2_000 },
      selectedShapeIds: ['shape_rect'],
    });
    const idlePresence = makePresence({
      userId: 'u_idle',
      displayName: 'Idle Bob',
      color: '#DC2626',
      cursor: { x: 80, y: 90, updatedAt: now - 15_000 },
      selectedShapeIds: [],
    });
    const selfPresence = makePresence({
      userId: 'u_self',
      displayName: 'Me',
      cursor: { x: 10, y: 10, updatedAt: now },
      selectedShapeIds: ['shape_rect'],
    });

    expect(isCursorIdle(activePresence, now, 10_000)).toBe(false);
    expect(isCursorIdle(idlePresence, now, 10_000)).toBe(true);

    const html = renderToStaticMarkup(
      <RemoteCursorsOverlay
        presences={[activePresence, idlePresence, selfPresence]}
        shapes={[rectShape, penShape]}
        viewport={viewport}
        currentUserId="u_self"
        now={now}
      />,
    );

    expect(html).toContain('pointer-events-none');
    expect(html).toContain('Active Alice');
    expect(html).toContain('Idle Bob');
    expect(html).not.toContain('data-user-id="u_self"');
    expect(html).toContain('data-slot="remote-selection-highlight"');
    expect(html).toContain('translate3d(200px, 130px, 0)');
    expect(html).toContain('data-idle="false"');
    expect(html).toContain('data-idle="true"');
  });
});

describe('ReadonlySeatBanner (AC-06, AC-10)', () => {
  test('renders nothing in edit mode, amber overflow banner when full, and green claim button when seat frees up', () => {
    const editTree = ReadonlySeatBanner({
      role: 'editor',
      effectiveMode: 'edit',
      t: messages.zh,
    });
    expect(editTree).toBeNull();

    // Free 3-editor overflow state -> Upgrade Premium CTA
    let upgraded = 0;
    const overflowTree = ReadonlySeatBanner({
      role: 'editor',
      effectiveMode: 'readonly_overflow',
      canClaimSeat: false,
      seatLimit: 3,
      onUpgradePremium: () => {
        upgraded += 1;
      },
      t: messages.zh,
    });
    const overflowHtml = renderToStaticMarkup(overflowTree as React.ReactElement);
    expect(overflowHtml).toContain('data-mode="readonly-overflow"');
    expect(overflowHtml).toContain('当前已有 3 位成员正在协同编辑（Free 版上限），你正处于只读围观模式');
    expect(overflowHtml).toContain('升级 Premium 解锁无限并发');

    const upgradeBtns = findReactElements(
      overflowTree,
      (el) => el.props['data-slot'] === 'upgrade-premium-seat-button',
    );
    expect(upgradeBtns.length).toBe(1);
    (upgradeBtns[0].props.onClick as () => void)();
    expect(upgraded).toBe(1);

    // Seat becomes available -> Green banner with Claim Edit Seat button
    let claimed = 0;
    const claimTree = ReadonlySeatBanner({
      role: 'editor',
      effectiveMode: 'readonly_overflow',
      canClaimSeat: true,
      onClaimEditSeat: () => {
        claimed += 1;
      },
      t: messages.zh,
    });
    const claimHtml = renderToStaticMarkup(claimTree as React.ReactElement);
    expect(claimHtml).toContain('data-mode="seat-available"');
    expect(claimHtml).toContain('当前已有空位');
    expect(claimHtml).toContain('切换为编辑模式');

    const claimBtns = findReactElements(
      claimTree,
      (el) => el.props['data-slot'] === 'claim-edit-seat-button',
    );
    expect(claimBtns.length).toBe(1);
    (claimBtns[0].props.onClick as () => void)();
    expect(claimed).toBe(1);

    // Viewer & Commenter badges
    const viewerHtml = renderToStaticMarkup(
      <ReadonlySeatBanner role="viewer" effectiveMode="view" t={messages.en} />,
    );
    expect(viewerHtml).toContain('data-mode="viewer"');
    expect(viewerHtml).toContain(messages.en.collabRoleViewerNotice);

    const commenterHtml = renderToStaticMarkup(
      <ReadonlySeatBanner role="commenter" effectiveMode="comment" t={messages.en} />,
    );
    expect(commenterHtml).toContain('data-mode="commenter"');
    expect(commenterHtml).toContain(messages.en.collabRoleCommenterNotice);
  });
});

describe('UnsyncedRecoveryDialog (AC-06, AC-10)', () => {
  test('renders non-destructive recovery actions in both revoked and downgraded modes', () => {
    const closedHtml = renderToStaticMarkup(
      <UnsyncedRecoveryDialog
        open={false}
        reason="revoked"
        boardName="Q4 Plan"
        onExportJson={() => {}}
        onSavePersonalCopy={() => {}}
        t={messages.zh}
      />,
    );
    expect(closedHtml).toBe('');

    const revokedHtml = renderToStaticMarkup(
      <UnsyncedRecoveryDialog
        open
        reason="revoked"
        boardName="Q4 产品规划"
        unsyncedChangeCount={4}
        onExportJson={() => {}}
        onSavePersonalCopy={() => {}}
        onClose={() => {}}
        t={messages.zh}
      />,
    );
    expect(revokedHtml).toContain('role="dialog"');
    expect(revokedHtml).toContain('Q4 产品规划');
    expect(revokedHtml).toContain('共有 4 项本地未同步改动');
    expect(revokedHtml).toContain('导出 JSON 备份');
    expect(revokedHtml).toContain('另存为个人副本');
    expect(revokedHtml).toContain(messages.zh.collabRecoveryDescriptionRevoked);

    const downgradedHtml = renderToStaticMarkup(
      <UnsyncedRecoveryDialog
        open
        reason="downgraded"
        boardName="Architecture Map"
        unsyncedChangeCount={1}
        onExportJson={() => {}}
        onSavePersonalCopy={() => {}}
        t={messages.en}
      />,
    );
    expect(downgradedHtml).toContain('1 unsynced local change');
    expect(downgradedHtml).toContain(messages.en.collabRecoveryExportJson);
    expect(downgradedHtml).toContain(messages.en.collabRecoverySaveCopy);
    expect(downgradedHtml).toContain(messages.en.collabRecoveryDescriptionDowngraded);
  });
});

describe('CollaborationShareModal dual-tab states (AC-09, AC-11)', () => {
  const sampleCollaborators = [
    {
      memberId: 'mbr_owner',
      boardOwnerId: 'owner_1',
      boardId: 'board_1',
      memberUserId: 'owner_1',
      invitedEmail: 'owner@cattenbox.dev',
      role: 'owner' as const,
      status: 'active' as const,
      invitedBy: 'owner_1',
      acceptedAt: '2026-12-01T00:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    {
      memberId: 'mbr_guest',
      boardOwnerId: 'owner_1',
      boardId: 'board_1',
      memberUserId: null,
      invitedEmail: 'guest@partner.io',
      role: 'editor' as const,
      status: 'pending' as const,
      invitedBy: 'owner_1',
      acceptedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ];

  const freeOwnerData: BoardCollaboratorsResponse = {
    boardId: 'board_1',
    boardOwnerId: 'owner_1',
    role: 'owner',
    entitlements: FREE_ENTITLEMENTS,
    collaborators: sampleCollaborators,
    shareLinks: {
      viewer: makeShareLink({ role: 'viewer' }),
      commenter: null,
      editor: null,
    },
    shareLinksList: [makeShareLink({ role: 'viewer' })],
  };

  const premiumOwnerData: BoardCollaboratorsResponse = {
    boardId: 'board_1',
    boardOwnerId: 'owner_1',
    role: 'owner',
    entitlements: PREMIUM_ENTITLEMENTS,
    collaborators: sampleCollaborators,
    shareLinks: {
      viewer: makeShareLink({ role: 'viewer', includeArticles: true }),
      commenter: makeShareLink({ role: 'commenter', expiresAt: '2026-12-31T00:00:00.000Z' }),
      editor: makeShareLink({ role: 'editor' }),
    },
    shareLinksList: [
      makeShareLink({ role: 'viewer', includeArticles: true }),
      makeShareLink({ role: 'commenter', expiresAt: '2026-12-31T00:00:00.000Z' }),
      makeShareLink({ role: 'editor' }),
    ],
  };

  test('Owner + Free workspace renders inline Premium upgrade guide on Collaborators & locked badges on Links', () => {
    const tab1Html = renderToStaticMarkup(
      <CollaborationShareModal
        boardId="board_1"
        workspaceId="ws_1"
        getToken={async () => 'tok'}
        onClose={() => {}}
        onUpgradePremium={() => {}}
        initialTab="collaborators"
        initialData={freeOwnerData}
        t={messages.zh}
      />,
    );

    expect(tab1Html).toContain('data-slot="panel-collaborators"');
    expect(tab1Html).toContain('data-slot="invite-collaborator-submit"');
    expect(tab1Html).toContain('data-slot="premium-upgrade-guide-card"');
    expect(tab1Html).toContain('data-slot="modal-upgrade-premium-button"');
    expect(tab1Html).toContain('guest@partner.io');
    expect(tab1Html).toContain(messages.zh.collabStatusPending);

    const tab2Html = renderToStaticMarkup(
      <CollaborationShareModal
        boardId="board_1"
        workspaceId="ws_1"
        getToken={async () => 'tok'}
        onClose={() => {}}
        onUpgradePremium={() => {}}
        initialTab="links"
        initialData={freeOwnerData}
        shareOrigin="https://cattenbox.dev"
        t={messages.zh}
      />,
    );

    expect(tab2Html).toContain('data-slot="panel-share-links"');
    expect(tab2Html).toContain('data-level="viewer"');
    expect(tab2Html).toContain('data-level="commenter"');
    expect(tab2Html).toContain('data-level="editor"');
    expect(tab2Html).toContain('https://cattenbox.dev/share/');
    expect(tab2Html).toContain(messages.zh.collabLinkNoSignIn);
    expect(tab2Html).toContain(messages.zh.collabLinkRequiresSignIn);
    const lockBadges = tab2Html.match(/data-slot="premium-lock-badge"/g) ?? [];
    expect(lockBadges.length).toBe(2);
  });

  test('Owner + Premium workspace hides upgrade card and renders all 3 tiered links + legacy public showcase', () => {
    const tab1Html = renderToStaticMarkup(
      <CollaborationShareModal
        boardId="board_1"
        workspaceId="ws_1"
        getToken={async () => 'tok'}
        onClose={() => {}}
        initialTab="collaborators"
        initialData={premiumOwnerData}
        t={messages.en}
      />,
    );
    expect(tab1Html).not.toContain('data-slot="premium-upgrade-guide-card"');

    const tab2Html = renderToStaticMarkup(
      <CollaborationShareModal
        boardId="board_1"
        workspaceId="ws_1"
        articleCount={2}
        getToken={async () => 'tok'}
        onClose={() => {}}
        initialTab="links"
        initialData={premiumOwnerData}
        shareOrigin="https://cattenbox.dev"
        legacyPublicShare={{
          enabled: true,
          publicUrl: 'https://cattenbox.dev/public/boards/pub_123',
          includeArticles: true,
          allowPublicComments: true,
          onToggleEnabled: () => {},
          onToggleIncludeArticles: () => {},
          onToggleAllowPublicComments: () => {},
        }}
        t={messages.en}
      />,
    );

    expect(tab2Html).not.toContain('data-slot="premium-lock-badge"');
    expect(tab2Html).toContain('Expires 2026-12-31');
    expect(tab2Html).toContain('Also share 2 referenced articles');
    expect(tab2Html).toContain('data-slot="legacy-public-share-section"');
    expect(tab2Html).toContain('https://cattenbox.dev/public/boards/pub_123');
    const resetTriggers = tab2Html.match(/data-slot="reset-link-trigger"/g) ?? [];
    expect(resetTriggers.length).toBe(3);
  });

  test('Viewer (non-owner) sees read-only member list with no invite form or mutation controls', () => {
    const viewerData: BoardCollaboratorsResponse = {
      ...freeOwnerData,
      role: 'viewer',
    };

    const html = renderToStaticMarkup(
      <CollaborationShareModal
        boardId="board_1"
        workspaceId="ws_1"
        getToken={async () => 'tok'}
        onClose={() => {}}
        currentRole="viewer"
        initialTab="collaborators"
        initialData={viewerData}
        t={messages.en}
      />,
    );

    expect(html).toContain('data-slot="readonly-members-notice"');
    expect(html).toContain(messages.en.collabReadOnlyMembersHint);
    expect(html).not.toContain('data-slot="invite-collaborator-submit"');
    expect(html).not.toContain('data-slot="premium-upgrade-guide-card"');
    expect(html).not.toContain('<select');
  });
});
