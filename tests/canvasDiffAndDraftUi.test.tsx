import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { messages } from '../src/i18n';
import type { BoardShape } from '../src/types';
import type {
  BoardDraftDetail,
  BoardDraftSummary,
  DraftConflictResolution,
  DraftEventControlEvent,
  ShapeDiffItem,
} from '../src/types/drafts';
import {
  applyDraftEventToList,
  applyDraftMergeLocally,
  BoardCollaborationStore,
  buildDraftRequestHeaders,
  BunWebSocketProvider,
  computeThreeWayShapeDiff,
  computeTwoWayShapeDiff,
  countActiveHumanCollaborators,
  createBoardDraft,
  createDraftApiClient,
  DraftApiError,
  getBoardDraft,
  isDraftLimitReachedError,
  isUnresolvedConflictsError,
  listBoardDrafts,
  mergeBoardDraft,
  rejectBoardDraft,
  shouldApplyDraftMergeLocally,
  shouldPreferAiDraft,
} from '../src/features/collaboration';
import {
  CanvasDiffOverlay,
  countUnresolvedSelectedConflicts,
  DraftReviewBanner,
  DraftReviewDrawer,
} from '../src/components/collaboration';
import { Topbar } from '../src/components/Topbar';
import { CollabFrameType, encodePrefixedFrame } from '../src/types/collaboration';

function makeRect(overrides: Partial<Extract<BoardShape, { type: 'rectangle' }>> & { id: string }): BoardShape {
  return {
    type: 'rectangle',
    x: 100,
    y: 100,
    width: 200,
    height: 120,
    fill: '#ffffff',
    stroke: '#1e293b',
    strokeWidth: 2,
    opacity: 1,
    text: 'Node',
    ...overrides,
  };
}

function makeDraftSummary(overrides: Partial<BoardDraftSummary> = {}): BoardDraftSummary {
  return {
    draftId: 'drf_1',
    boardOwnerId: 'org_owner_a',
    boardId: 'board_1',
    baseRevision: 4,
    title: 'Architecture Diagram Proposal',
    summary: 'Adds auth gateway and updates database label',
    status: 'ready_for_review',
    actorType: 'mcp_agent',
    actorUserId: 'tok_claude',
    actorName: 'Claude MCP',
    layoutReport: { ok: true, issueCount: 0, issues: [] },
    reviewNote: null,
    mergedVersionId: null,
    changeSummary: { added: 1, modified: 1, deleted: 1, articlesChanged: 1 },
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:05:00.000Z',
    ...overrides,
  };
}

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = MockWebSocket.OPEN;
  binaryType = 'arraybuffer';
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;

  constructor(public readonly url: string) {
    queueMicrotask(() => this.onopen?.());
  }

  send(data: ArrayBuffer | Uint8Array): void {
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

describe('draftDiffEngine: 3-way shape diff & merge helpers', () => {
  test('classifies added, modified, deleted, attribute-level non-conflict, and same-field conflict', () => {
    const baseShapes: BoardShape[] = [
      makeRect({ id: 's-keep', x: 0, y: 0, text: 'Unchanged' }),
      makeRect({ id: 's-attr-merge', x: 100, y: 100, text: 'Old Text', fill: '#ffffff' }),
      makeRect({ id: 's-conflict', x: 300, y: 100, text: 'Original' }),
      makeRect({ id: 's-delete', x: 500, y: 100, text: 'Will Delete' }),
    ];

    const draftShapes: BoardShape[] = [
      makeRect({ id: 's-keep', x: 0, y: 0, text: 'Unchanged' }),
      // Draft updates text & fill while leaving x/y untouched
      makeRect({ id: 's-attr-merge', x: 100, y: 100, text: 'AI Refined', fill: '#dbeafe' }),
      // Draft updates text
      makeRect({ id: 's-conflict', x: 300, y: 100, text: 'Draft Version' }),
      // s-delete removed
      // s-added created
      makeRect({ id: 's-added', x: 700, y: 200, text: 'New Gateway' }),
    ];

    const mainShapes: BoardShape[] = [
      makeRect({ id: 's-keep', x: 0, y: 0, text: 'Unchanged' }),
      // Human moved x/y on main (disjoint from draft's text/fill edit!)
      makeRect({ id: 's-attr-merge', x: 180, y: 240, text: 'Old Text', fill: '#ffffff' }),
      // Human also edited text on main -> TRUE conflict!
      makeRect({ id: 's-conflict', x: 300, y: 100, text: 'Human Version' }),
      makeRect({ id: 's-delete', x: 500, y: 100, text: 'Will Delete' }),
    ];

    const diff = computeThreeWayShapeDiff(baseShapes, draftShapes, mainShapes, 7);

    expect(diff.currentMainRevision).toBe(7);
    expect(diff.summary).toEqual({ added: 1, modified: 1, deleted: 1, conflicts: 1 });

    const byId = new Map(diff.items.map((item) => [item.shapeId, item]));
    expect(byId.get('s-keep')).toBeUndefined();
    expect(byId.get('s-added')?.kind).toBe('added');
    expect(byId.get('s-delete')?.kind).toBe('deleted');

    // Disjoint attribute edits auto-merge without conflict
    const attrItem = byId.get('s-attr-merge');
    expect(attrItem?.kind).toBe('modified');
    expect(attrItem?.changedFields).toEqual(['fill', 'text']);
    expect(attrItem?.conflictingFields).toEqual([]);

    // Same-field concurrent edits are flagged as conflict
    const conflictItem = byId.get('s-conflict');
    expect(conflictItem?.kind).toBe('conflict');
    expect(conflictItem?.conflictingFields).toEqual(['text']);

    // Local merge fallback preserves human's x/y while applying AI's text/fill & chosen conflict resolution
    const merged = applyDraftMergeLocally(mainShapes, diff.items, {
      acceptedShapeIds: new Set(['s-added', 's-attr-merge', 's-conflict']), // exclude s-delete!
      conflictResolutions: { 's-conflict': 'keep_main' },
    });
    const mergedMap = new Map(merged.map((s) => [s.id, s]));
    expect(mergedMap.has('s-added')).toBe(true);
    expect(mergedMap.has('s-delete')).toBe(true); // excluded from merge
    const mergedAttr = mergedMap.get('s-attr-merge') as Extract<BoardShape, { type: 'rectangle' }>;
    expect(mergedAttr.x).toBe(180);
    expect(mergedAttr.y).toBe(240);
    expect(mergedAttr.text).toBe('AI Refined');
    expect(mergedAttr.fill).toBe('#dbeafe');
    const mergedConflict = mergedMap.get('s-conflict') as Extract<BoardShape, { type: 'rectangle' }>;
    expect(mergedConflict.text).toBe('Human Version');
  });

  test('flags delete-vs-modify as conflict and supports 2-way version snapshot diff', () => {
    const base = [makeRect({ id: 's1', text: 'Before' })];
    const draft: BoardShape[] = [];
    const main = [makeRect({ id: 's1', text: 'Human Edited' })];

    const threeWay = computeThreeWayShapeDiff(base, draft, main, 2);
    expect(threeWay.summary.conflicts).toBe(1);
    expect(threeWay.items[0]?.kind).toBe('conflict');
    expect(threeWay.items[0]?.conflictingFields).toContain('deleted');

    const versionDiff = computeTwoWayShapeDiff(
      [makeRect({ id: 's1', text: 'Historical' }), makeRect({ id: 's2', text: 'Old Node' })],
      [makeRect({ id: 's1', text: 'Current' }), makeRect({ id: 's3', text: 'New Node' })],
      5,
    );
    expect(versionDiff.summary).toEqual({ added: 1, modified: 1, deleted: 1, conflicts: 0 });
  });

  test('AI draft routing helpers and Yjs clock merge guard behave accurately', () => {
    expect(
      shouldPreferAiDraft({ alwaysPreviewAiDraft: false, activeHumanCollaboratorCount: 1 }),
    ).toBe(false);
    expect(
      shouldPreferAiDraft({ alwaysPreviewAiDraft: true, activeHumanCollaboratorCount: 1 }),
    ).toBe(true);
    expect(
      shouldPreferAiDraft({ alwaysPreviewAiDraft: false, activeHumanCollaboratorCount: 2 }),
    ).toBe(true);

    expect(
      countActiveHumanCollaborators([
        { userId: 'u1', actorType: 'human' },
        { userId: 'u1', actorType: 'human' }, // duplicate tab
        { userId: 'agent_1', actorType: 'mcp_agent' }, // MCP agent excluded from human count
      ]),
    ).toBe(1);
    expect(
      countActiveHumanCollaborators([
        { userId: 'u1', actorType: 'human' },
        { userId: 'u2', actorType: 'human' },
      ]),
    ).toBe(2);

    // CRITICAL YJS CLOCK RULE: never apply locally when WS is connected
    expect(shouldApplyDraftMergeLocally({ remoteSyncActive: true, wsStatus: 'connected' })).toBe(
      false,
    );
    expect(shouldApplyDraftMergeLocally({ remoteSyncActive: true, wsStatus: 'offline' })).toBe(true);
    expect(shouldApplyDraftMergeLocally({ remoteSyncActive: false, wsStatus: 'connected' })).toBe(
      true,
    );

    const d1 = makeDraftSummary({ draftId: 'drf_1', status: 'ready_for_review' });
    const afterCreate = applyDraftEventToList([], { action: 'created', draft: d1 });
    expect(afterCreate).toHaveLength(1);
    const afterMerge = applyDraftEventToList(afterCreate, {
      action: 'merged',
      draft: { ...d1, status: 'merged' },
    });
    expect(afterMerge).toHaveLength(0);
  });
});

describe('draftApi: cross-org safe REST client & error handling', () => {
  test('never pollutes X-Workspace-Id with a foreign boardOwnerId and passes exact owner + share token', async () => {
    const foreignHeaders = buildDraftRequestHeaders({
      callerOrgId: 'org_caller',
      boardOwnerId: 'org_foreign_owner',
      shareToken: 'sh_abc123',
      bearerToken: 'jwt_123',
      withJson: true,
    });
    expect(foreignHeaders['X-Workspace-Id']).toBeUndefined();
    expect(foreignHeaders['X-Share-Token']).toBe('sh_abc123');
    expect(foreignHeaders.Authorization).toBe('Bearer jwt_123');

    const ownOrgHeaders = buildDraftRequestHeaders({
      callerOrgId: 'org_caller',
      boardOwnerId: 'org_caller',
      bearerToken: 'jwt_123',
    });
    expect(ownOrgHeaders['X-Workspace-Id']).toBe('org_caller');

    const requests: Array<{ url: string; method: string; headers: Headers; body: unknown }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      requests.push({ url: String(input), method: init?.method ?? 'GET', headers, body });

      if (String(input).endsWith('/merge?owner=org_foreign')) {
        return new Response(
          JSON.stringify({
            ok: true,
            draft: makeDraftSummary({ status: 'merged' }),
            revision: 9,
          }),
          { status: 200 },
        );
      }
      if (String(input).includes('/reject')) {
        return new Response(
          JSON.stringify({ ok: true, draft: makeDraftSummary({ status: 'changes_requested', reviewNote: 'Fix labels' }) }),
          { status: 200 },
        );
      }
      if (String(input).includes('/drafts/drf_1')) {
        return new Response(
          JSON.stringify({
            draft: {
              ...makeDraftSummary(),
              baseSnapshot: { shapes: [] },
              draftSnapshot: { shapes: [] },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ drafts: [makeDraftSummary()], activeDraftCount: 1, maxActiveDrafts: 1 }),
        { status: 200 },
      );
    }) as typeof fetch;

    const scope = {
      apiEndpoint: 'https://app.cattenbox.test/api',
      getToken: async () => 'tok_jwt',
      fetchImpl: mockFetch,
      boardOwnerId: 'org_foreign',
      shareToken: 'sh_edit_link',
      callerOrgId: 'org_my_own',
    };

    const listRes = await listBoardDrafts('board_42', scope);
    expect(listRes.activeDraftCount).toBe(1);

    await getBoardDraft('board_42', 'drf_1', scope);

    const mergeRes = await mergeBoardDraft(
      'board_42',
      'drf_1',
      {
        acceptedShapeIds: ['s1'],
        excludedShapeIds: ['s2'],
        conflictResolutions: { s1: 'accept_draft' },
        acceptedArticleIds: ['art_1'],
      },
      scope,
    );
    expect(mergeRes.revision).toBe(9);

    await rejectBoardDraft('board_42', 'drf_1', { reviewNote: 'Fix labels', discard: false }, scope);

    for (const req of requests) {
      expect(req.url).toContain('owner=org_foreign');
      expect(req.headers.get('x-share-token')).toBe('sh_edit_link');
      expect(req.headers.get('x-workspace-id')).toBeNull();
    }

    const mergeReq = requests.find((r) => r.url.includes('/merge'));
    expect(mergeReq?.body).toEqual({
      boardOwnerId: 'org_foreign',
      acceptedShapeIds: ['s1'],
      excludedShapeIds: ['s2'],
      conflictResolutions: { s1: 'accept_draft' },
      acceptedArticleIds: ['art_1'],
    });
  });

  test('handles 402 draft_limit_reached and 409 unresolved_draft_conflicts with diffPlan', async () => {
    const client = createDraftApiClient({
      apiEndpoint: 'https://app.cattenbox.test/api',
      getToken: async () => 'tok_jwt',
      fetchImpl: (async (input: RequestInfo | URL) => {
        if (String(input).includes('/merge')) {
          return new Response(
            JSON.stringify({
              error: 'unresolved_draft_conflicts',
              code: 'unresolved_draft_conflicts',
              diffPlan: {
                currentMainRevision: 12,
                items: [
                  {
                    shapeId: 's-conflict',
                    kind: 'conflict',
                    baseShape: { id: 's-conflict', text: 'A' },
                    draftShape: { id: 's-conflict', text: 'B' },
                    mainShape: { id: 's-conflict', text: 'C' },
                    changedFields: ['text'],
                    conflictingFields: ['text'],
                  },
                ],
                summary: { added: 0, modified: 0, deleted: 0, conflicts: 1 },
              },
            }),
            { status: 409 },
          );
        }
        return new Response(
          JSON.stringify({
            error: 'draft_limit_reached',
            code: 'draft_limit_reached',
            activeDraftCount: 1,
            maxActiveDrafts: 1,
          }),
          { status: 402 },
        );
      }) as typeof fetch,
    });

    let limitErr: unknown = null;
    try {
      await client.createBoardDraft('board_1', {
        title: 'Second draft',
        draftSnapshot: { shapes: [] },
      });
    } catch (err) {
      limitErr = err;
    }
    expect(limitErr).toBeInstanceOf(DraftApiError);
    expect(isDraftLimitReachedError(limitErr)).toBe(true);

    let conflictErr: unknown = null;
    try {
      await client.mergeBoardDraft('board_1', 'drf_1', { acceptedShapeIds: ['s-conflict'] });
    } catch (err) {
      conflictErr = err;
    }
    expect(isUnresolvedConflictsError(conflictErr)).toBe(true);
    expect((conflictErr as DraftApiError).diffPlan?.summary.conflicts).toBe(1);

    // Ensure createBoardDraft direct export also compiles and works
    expect(typeof createBoardDraft).toBe('function');
  });
});

describe('BunWebSocketProvider 0x03 draft_event handling', () => {
  test('emits draft_event to subscribers, updates activeDraftCount, and forwards revision without resetting Y.Doc', async () => {
    const store = new BoardCollaborationStore({
      initialShapes: [makeRect({ id: 'existing-1', text: 'Keep me' })],
    });
    let createdSocket: MockWebSocket | null = null;
    const receivedDraftEvents: DraftEventControlEvent[] = [];
    const receivedRevisions: number[] = [];

    const provider = new BunWebSocketProvider({
      boardId: 'board_1',
      store,
      apiEndpoint: 'https://app.cattenbox.test/api',
      getToken: async () => 'jwt_tok',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            ticket: 't1',
            ticketId: 'tid1',
            wsPath: '/api/ws/boards/board_1?ticket=t1',
            boardId: 'board_1',
            boardOwnerId: 'owner_1',
            role: 'owner',
            via: 'owner_workspace',
            shareLinkId: null,
            isAuthenticated: true,
            entitlements: {
              tier: 'premium',
              isPremium: true,
              maxConcurrentEditors: null,
              maxActiveDrafts: null,
              maxVisibleVersions: 50,
              canInviteExternalCollaborators: true,
              canCreatePrivilegedShareLinks: true,
            },
            issuedAt: Date.now(),
            expiresAt: Date.now() + 30_000,
          }),
          { status: 200 },
        )) as typeof fetch,
      WebSocketImpl: class extends MockWebSocket {
        constructor(url: string) {
          super(url);
          createdSocket = this;
        }
      } as unknown as typeof WebSocket,
      onDraftEvent: (event) => receivedDraftEvents.push(event),
      onBoardRevision: (rev) => receivedRevisions.push(rev),
    });

    const subEvents: DraftEventControlEvent[] = [];
    provider.onDraftEvent((event) => subEvents.push(event));
    provider.connect();
    await new Promise((r) => setTimeout(r, 15));

    const payload: DraftEventControlEvent = {
      type: 'draft_event',
      action: 'ready_for_review',
      boardId: 'board_1',
      boardOwnerId: 'owner_1',
      draft: makeDraftSummary(),
      activeDraftCount: 2,
      revision: 11,
    };
    const frame = encodePrefixedFrame(
      CollabFrameType.CONTROL,
      new TextEncoder().encode(JSON.stringify(payload)),
    );
    createdSocket!.receive(frame);
    await new Promise((r) => setTimeout(r, 5));

    expect(receivedDraftEvents).toHaveLength(1);
    expect(subEvents).toHaveLength(1);
    expect(provider.getState().activeDraftCount).toBe(2);
    expect(receivedRevisions).toContain(11);
    expect(store.getShapes().map((s) => s.id)).toEqual(['existing-1']);

    provider.destroy();
    store.destroy();
  });
});

describe('CanvasDiffOverlay, DraftReviewDrawer & Topbar Draft UI', () => {
  const sampleItems: ShapeDiffItem[] = [
    {
      shapeId: 's-added',
      kind: 'added',
      baseShape: null,
      draftShape: makeRect({ id: 's-added', x: 100, y: 80, text: 'Auth Service' }) as Record<string, unknown>,
      mainShape: null,
      changedFields: ['text', 'x', 'y'],
      conflictingFields: [],
    },
    {
      shapeId: 's-mod',
      kind: 'modified',
      baseShape: makeRect({ id: 's-mod', x: 300, y: 120, text: 'Old API' }) as Record<string, unknown>,
      draftShape: makeRect({ id: 's-mod', x: 360, y: 160, text: 'New API v2' }) as Record<string, unknown>,
      mainShape: makeRect({ id: 's-mod', x: 300, y: 120, text: 'Old API' }) as Record<string, unknown>,
      changedFields: ['text', 'x', 'y'],
      conflictingFields: [],
    },
    {
      shapeId: 's-del',
      kind: 'deleted',
      baseShape: makeRect({ id: 's-del', x: 520, y: 140, text: 'Legacy Cache' }) as Record<string, unknown>,
      draftShape: null,
      mainShape: makeRect({ id: 's-del', x: 520, y: 140, text: 'Legacy Cache' }) as Record<string, unknown>,
      changedFields: ['deleted'],
      conflictingFields: [],
    },
    {
      shapeId: 's-conf',
      kind: 'conflict',
      baseShape: makeRect({ id: 's-conf', x: 700, y: 140, text: 'Base Title' }) as Record<string, unknown>,
      draftShape: makeRect({ id: 's-conf', x: 700, y: 140, text: 'AI Title' }) as Record<string, unknown>,
      mainShape: makeRect({ id: 's-conf', x: 700, y: 140, text: 'Human Title' }) as Record<string, unknown>,
      changedFields: ['text'],
      conflictingFields: ['text'],
    },
  ];

  test('CanvasDiffOverlay renders emerald/amber/red indicators, dashed ghost for moved shapes, popover for focused item, and dims excluded shapes', () => {
    const html = renderToStaticMarkup(
      React.createElement(CanvasDiffOverlay, {
        items: sampleItems,
        selectedIds: new Set(['s-added', 's-mod', 's-conf']), // s-del excluded
        conflictResolutions: {},
        focusedShapeId: 's-mod',
        viewport: { x: 20, y: 10, scale: 1 },
        t: messages.en,
      }),
    );

    expect(html).toContain('data-slot="canvas-diff-overlay"');
    expect(html).toContain('data-diff-kind="added"');
    expect(html).toContain('#10b981');
    expect(html).toContain('Auth Service');

    expect(html).toContain('data-diff-kind="modified"');
    expect(html).toContain('#f59e0b');
    // Moved modified shape renders ghost outline at original position
    expect(html).toContain('data-slot="diff-ghost-outline"');
    // Focused modified shape displays before -> after comparison popover
    expect(html).toContain('data-slot="diff-comparison-popover"');
    expect(html).toContain('Old API');
    expect(html).toContain('New API v2');

    // Excluded deleted item is dimmed
    expect(html).toContain('data-diff-kind="deleted"');
    expect(html).toContain('data-included="false"');
    expect(html).toContain('#ef4444');
  });

  test('DraftReviewDrawer blocks Merge until selected conflicts are resolved and supports Keep Main / Accept Draft', () => {
    const diffResult = {
      currentMainRevision: 5,
      items: sampleItems,
      summary: { added: 1, modified: 1, deleted: 1, conflicts: 1 },
    };

    const draftDetail: BoardDraftDetail = {
      ...makeDraftSummary(),
      baseSnapshot: { shapes: [] },
      draftSnapshot: { shapes: [] },
      articleDiffs: [
        {
          articleId: 'art_1',
          title: 'System RFC',
          baseMarkdown: 'Old line',
          draftMarkdown: 'New line',
        },
      ],
    };

    const selectedAll = new Set(sampleItems.map((i) => i.shapeId));
    expect(countUnresolvedSelectedConflicts(sampleItems, selectedAll, {})).toBe(1);
    expect(
      countUnresolvedSelectedConflicts(sampleItems, selectedAll, { 's-conf': 'keep_main' }),
    ).toBe(0);
    // Unchecking the conflicted item also removes it as a blocker
    expect(
      countUnresolvedSelectedConflicts(sampleItems, new Set(['s-added', 's-mod']), {}),
    ).toBe(0);

    // Unresolved conflict -> Merge button is disabled and warning notice is shown
    const unresolvedHtml = renderToStaticMarkup(
      React.createElement(DraftReviewDrawer, {
        open: true,
        activeDraft: draftDetail,
        diffResult,
        selectedShapeIds: selectedAll,
        selectedArticleIds: new Set(['art_1']),
        conflictResolutions: {},
        canReview: true,
        t: messages.en,
        onToggleShapeIncluded: () => {},
        onToggleAllShapes: () => {},
        onToggleArticleIncluded: () => {},
        onResolveConflict: () => {},
        onFocusShape: () => {},
        onOpenArticleDiff: () => {},
        onMerge: () => {},
        onRequestChanges: () => {},
        onDiscard: () => {},
        onExit: () => {},
      }),
    );

    expect(unresolvedHtml).toContain('Architecture Diagram Proposal');
    expect(unresolvedHtml).toContain('MCP Agent · Claude MCP');
    expect(unresolvedHtml).toContain('Layout verified');
    expect(unresolvedHtml).toContain('Keep Main Board');
    expect(unresolvedHtml).toContain('Accept Draft');
    expect(unresolvedHtml).toContain('data-slot="unresolved-conflicts-notice"');
    expect(unresolvedHtml).toMatch(/<button[^>]*data-slot="draft-merge-button"[^>]*disabled=""/);
    expect(unresolvedHtml).toContain('Request Changes');
    expect(unresolvedHtml).toContain('Discard');
    expect(unresolvedHtml).toContain('View article diff');

    // Resolved conflict -> Merge button is enabled
    const resolutions: Record<string, DraftConflictResolution> = { 's-conf': 'accept_draft' };
    const resolvedHtml = renderToStaticMarkup(
      React.createElement(DraftReviewDrawer, {
        open: true,
        activeDraft: draftDetail,
        diffResult,
        selectedShapeIds: selectedAll,
        selectedArticleIds: new Set(['art_1']),
        conflictResolutions: resolutions,
        canReview: true,
        t: messages.en,
        onToggleShapeIncluded: () => {},
        onToggleAllShapes: () => {},
        onToggleArticleIncluded: () => {},
        onResolveConflict: () => {},
        onFocusShape: () => {},
        onOpenArticleDiff: () => {},
        onMerge: () => {},
        onRequestChanges: () => {},
        onDiscard: () => {},
        onExit: () => {},
      }),
    );
    expect(resolvedHtml).not.toContain('data-slot="unresolved-conflicts-notice"');
    expect(resolvedHtml).toContain('data-slot="draft-merge-button"');
    expect(resolvedHtml).not.toMatch(/<button[^>]*data-slot="draft-merge-button"[^>]*disabled=""/);

    const versionHtml = renderToStaticMarkup(
      React.createElement(DraftReviewDrawer, {
        open: true, mode: 'version', activeDraft: draftDetail, diffResult,
        selectedShapeIds: selectedAll, conflictResolutions: {}, canReview: true, t: messages.en,
        onToggleShapeIncluded: () => {}, onToggleAllShapes: () => {}, onResolveConflict: () => {},
        onFocusShape: () => {}, onMerge: () => {}, onExit: () => {}, onRestoreVersion: () => {},
      }),
    );
    expect(versionHtml).toContain('Restore entire board');
    expect(versionHtml).not.toContain('type="checkbox"');
    expect(versionHtml).not.toContain(messages.en.draftSelectedCount(selectedAll.size, diffResult.items.length));

    // Viewer / readOnly reviewer sees read-only notice and no mutating Merge button
    const viewerHtml = renderToStaticMarkup(
      React.createElement(DraftReviewDrawer, {
        open: true,
        activeDraft: draftDetail,
        diffResult,
        selectedShapeIds: selectedAll,
        conflictResolutions: resolutions,
        canReview: false,
        t: messages.zh,
        onToggleShapeIncluded: () => {},
        onToggleAllShapes: () => {},
        onResolveConflict: () => {},
        onFocusShape: () => {},
        onMerge: () => {},
        onExit: () => {},
      }),
    );
    expect(viewerHtml).toContain(messages.zh.draftReadOnlyNotice);
    expect(viewerHtml).not.toContain('data-slot="draft-merge-button"');
  });

  test('DraftReviewBanner renders layout issues count and Topbar displays Pending Drafts pill in EN and ZH', () => {
    const bannerHtml = renderToStaticMarkup(
      React.createElement(DraftReviewBanner, {
        title: 'AI Cluster Plan',
        actorType: 'ai_builtin',
        actorName: 'Cattenbox AI',
        summary: { added: 3, modified: 2, deleted: 0, conflicts: 0 },
        layoutReport: { ok: false, issueCount: 2 },
        t: messages.en,
        onExit: () => {},
      }),
    );
    expect(bannerHtml).toContain('2 layout issues');
    expect(bannerHtml).toContain('AI · Cattenbox AI');

    const prevStorage = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    };
    let topbarZh = '';
    try {
      topbarZh = renderToStaticMarkup(
        React.createElement(Topbar, {
          zoom: 1,
          language: 'zh',
          boardName: '架构设计',
          t: messages.zh,
          onZoomIn: () => {},
          onZoomOut: () => {},
          onResetView: () => {},
          onUndo: () => {},
          onRedo: () => {},
          onNewBoard: () => {},
          onOpenHome: () => {},
          onBoardNameChange: () => {},
          onLanguageChange: () => {},
          onExport: () => {},
          onExportPng: () => {},
          onImport: () => {},
          onAIGenerateBoard: () => {},
          onOpenBilling: () => {},
          onOpenAssets: () => {},
          onOpenArticles: () => {},
          onShare: () => {},
          canUndo: false,
          canRedo: false,
          activeDraftCount: 2,
          onOpenDraftReview: () => {},
        }),
      );
    } finally {
      if (prevStorage === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = prevStorage;
      }
    }
    expect(topbarZh).toContain('data-slot="topbar-pending-drafts-pill"');
    expect(topbarZh).toContain('待审阅提案 (2)');
  });
});

describe('Phase 2 EN/ZH i18n key parity', () => {
  test('all Phase 2 keys exist in both en and zh with matching types and non-empty strings', () => {
    const enKeys = Object.keys(messages.en).sort();
    const zhKeys = Object.keys(messages.zh).sort();
    expect(zhKeys).toEqual(enKeys);

    const p2Keys = enKeys.filter(
      (k) =>
        k.startsWith('draft') ||
        k.startsWith('articleDiff') ||
        k.startsWith('version') ||
        k.startsWith('token') ||
        k.startsWith('aiAlways') ||
        k.startsWith('aiChanges'),
    );
    expect(p2Keys.length).toBeGreaterThanOrEqual(55);

    for (const key of p2Keys) {
      const enVal = (messages.en as Record<string, unknown>)[key];
      const zhVal = (messages.zh as Record<string, unknown>)[key];
      expect(typeof zhVal).toBe(typeof enVal);
      if (typeof enVal === 'string' && typeof zhVal === 'string') {
        expect(enVal.trim().length).toBeGreaterThan(0);
        expect(zhVal.trim().length).toBeGreaterThan(0);
      } else if (typeof enVal === 'function' && typeof zhVal === 'function') {
        const enOut = (enVal as (...args: number[]) => string)(2, 5);
        const zhOut = (zhVal as (...args: number[]) => string)(2, 5);
        expect(enOut.trim().length).toBeGreaterThan(0);
        expect(zhOut.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
