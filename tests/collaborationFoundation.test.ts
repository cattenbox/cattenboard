import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { getSchema } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import StarterKit from '@tiptap/starter-kit';
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from '@tiptap/y-tiptap';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { Hono } from 'hono';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as Y from 'yjs';
import {
  extractClerkActorProfile,
  extractClerkOrgClaim,
  resolveClerkBoardRole,
} from '../server/clerkAuth';
import { buildRlsContextFromAuth, withRlsContext } from '../server/db/rls';
import {
  apiTokens,
  articles,
  boardDrafts,
  boardMembers,
  boardShareLinks,
  boardVersions,
  boardYjsDocs,
  boardYjsUpdates,
  workspaces,
} from '../server/db/schema';
import { readActiveOrgClaim, resolveScopeDefaultBoardRole } from '../server/lib/auth';
import { buildContentSecurityPolicy, securityHeaders } from '../server/securityHeaders';
import {
  assignCollaboratorColor,
  BOARD_ROLES,
  canCommentBoard,
  canDeleteBoard,
  canEditBoard,
  canManageSharing,
  canReviewDraft,
  COLLABORATOR_PALETTE,
  CollabFrameType,
  decodeArticleSyncFrame,
  decodeControlFrame,
  encodeArticleSyncFrame,
  encodeControlFrame,
  encodePrefixedFrame,
  getBoardRoleCapabilities,
  isBoardRole,
  isCollabFrameType,
  mapOrgRoleToBoardRole,
  normalizeClerkOrgRole,
  occupiesEditSeat,
  resolveEffectiveMode,
  seatModeFromEffectiveMode,
  type BoardRole,
  type CollabControlEvent,
  type CollaboratorPresence,
} from '../shared/collaboration';
import * as srcCollabReexport from '../src/types/collaboration';

describe('Clerk JWT v1/v2 org_role parsing and role mapping', () => {
  test('extracts Clerk JWT v1 org_id, org_slug, and org_role', () => {
    const v1Admin = {
      sub: 'user_1',
      org_id: 'org_acme',
      org_slug: 'acme',
      org_role: 'org:admin',
    };
    expect(extractClerkOrgClaim(v1Admin)).toEqual({
      orgId: 'org_acme',
      orgSlug: 'acme',
      orgRole: 'org:admin',
    });
    expect(readActiveOrgClaim(v1Admin)).toEqual({
      orgId: 'org_acme',
      orgSlug: 'acme',
      orgRole: 'org:admin',
    });
    expect(resolveClerkBoardRole(v1Admin)).toBe('owner');

    const v1Member = {
      sub: 'user_2',
      org_id: 'org_acme',
      org_slug: 'acme',
      org_role: 'org:member',
    };
    expect(resolveClerkBoardRole(v1Member)).toBe('editor');
    expect(resolveClerkBoardRole(v1Member, { defaultMemberRole: 'commenter' })).toBe('commenter');
  });

  test('extracts Clerk JWT v2 o.id, o.slg, and short/prefixed o.rol', () => {
    const v2ShortAdmin = {
      sub: 'user_3',
      o: { id: 'org_beta', slg: 'beta', rol: 'admin' },
    };
    expect(extractClerkOrgClaim(v2ShortAdmin)).toEqual({
      orgId: 'org_beta',
      orgSlug: 'beta',
      orgRole: 'org:admin',
    });
    expect(resolveClerkBoardRole(v2ShortAdmin)).toBe('owner');

    const v2ShortMember = {
      sub: 'user_4',
      o: { id: 'org_beta', slg: 'beta', rol: 'member' },
    };
    expect(extractClerkOrgClaim(v2ShortMember)).toEqual({
      orgId: 'org_beta',
      orgSlug: 'beta',
      orgRole: 'org:member',
    });
    expect(resolveClerkBoardRole(v2ShortMember)).toBe('editor');

    const v2Prefixed = {
      sub: 'user_5',
      o: { id: 'org_beta', slg: 'beta', rol: 'org:admin' },
    };
    expect(extractClerkOrgClaim(v2Prefixed).orgRole).toBe('org:admin');
    expect(resolveClerkBoardRole(v2Prefixed)).toBe('owner');
  });

  test('falls back to owner in personal mode without active organization', () => {
    const personalPayload = { sub: 'user_personal' };
    expect(extractClerkOrgClaim(personalPayload)).toEqual({
      orgId: undefined,
      orgSlug: undefined,
      orgRole: undefined,
    });
    expect(resolveClerkBoardRole(personalPayload)).toBe('owner');
    expect(mapOrgRoleToBoardRole(undefined, { hasOrg: false })).toBe('owner');
    expect(
      resolveScopeDefaultBoardRole({
        orgId: undefined,
        orgRole: undefined,
        authType: 'clerk',
      }),
    ).toBe('owner');
  });

  test('resolves API token scopes as editor (never owner) and extracts actor profile claims', () => {
    expect(
      resolveScopeDefaultBoardRole({
        orgId: 'org_acme',
        orgRole: 'org:admin',
        authType: 'api_token',
      }),
    ).toBe('editor');
    expect(
      resolveScopeDefaultBoardRole({
        orgId: undefined,
        orgRole: undefined,
        authType: 'api_token',
      }),
    ).toBe('editor');

    expect(normalizeClerkOrgRole('  Admin ')).toBe('org:admin');
    expect(normalizeClerkOrgRole('')).toBeUndefined();
    expect(normalizeClerkOrgRole(null)).toBeUndefined();

    expect(
      extractClerkActorProfile({
        email: 'Alice@Example.com',
        first_name: 'Alice',
        last_name: 'Chen',
      }),
    ).toEqual({
      email: 'alice@example.com',
      name: 'Alice Chen',
    });
  });
});

describe('BoardRole permission matrix and SeatMode helpers', () => {
  test('evaluates every role branch for edit, comment, sharing, delete, draft review, and seat usage', () => {
    const expected: Record<
      BoardRole,
      {
        canView: boolean;
        canEdit: boolean;
        canComment: boolean;
        canManageSharing: boolean;
        canDelete: boolean;
        canReviewDraft: boolean;
        occupiesEditSeat: boolean;
      }
    > = {
      owner: {
        canView: true,
        canEdit: true,
        canComment: true,
        canManageSharing: true,
        canDelete: true,
        canReviewDraft: true,
        occupiesEditSeat: true,
      },
      editor: {
        canView: true,
        canEdit: true,
        canComment: true,
        canManageSharing: false,
        canDelete: false,
        canReviewDraft: true,
        occupiesEditSeat: true,
      },
      commenter: {
        canView: true,
        canEdit: false,
        canComment: true,
        canManageSharing: false,
        canDelete: false,
        canReviewDraft: false,
        occupiesEditSeat: false,
      },
      viewer: {
        canView: true,
        canEdit: false,
        canComment: false,
        canManageSharing: false,
        canDelete: false,
        canReviewDraft: false,
        occupiesEditSeat: false,
      },
    };

    for (const role of BOARD_ROLES) {
      expect(isBoardRole(role)).toBe(true);
      expect(canEditBoard(role)).toBe(expected[role].canEdit);
      expect(canCommentBoard(role)).toBe(expected[role].canComment);
      expect(canManageSharing(role)).toBe(expected[role].canManageSharing);
      expect(canDeleteBoard(role)).toBe(expected[role].canDelete);
      expect(canReviewDraft(role)).toBe(expected[role].canReviewDraft);
      expect(occupiesEditSeat(role)).toBe(expected[role].occupiesEditSeat);
      expect(getBoardRoleCapabilities(role)).toEqual(expected[role]);
    }

    expect(isBoardRole('superadmin')).toBe(false);
    expect(canEditBoard(null)).toBe(false);
    expect(canCommentBoard(undefined)).toBe(false);
    expect(canManageSharing(null)).toBe(false);
    expect(getBoardRoleCapabilities(null)).toEqual({
      canView: false,
      canEdit: false,
      canComment: false,
      canManageSharing: false,
      canDelete: false,
      canReviewDraft: false,
      occupiesEditSeat: false,
    });
  });

  test('maps between BoardRole, SeatMode, and EffectiveMode consistently', () => {
    expect(resolveEffectiveMode('owner', 'editing')).toBe('edit');
    expect(resolveEffectiveMode('editor', 'readonly_overflow')).toBe('readonly_overflow');
    expect(resolveEffectiveMode('commenter', 'readonly_role')).toBe('comment');
    expect(resolveEffectiveMode('viewer', 'readonly_role')).toBe('view');
    expect(resolveEffectiveMode('viewer', 'editing')).toBe('view');

    expect(seatModeFromEffectiveMode('edit')).toBe('editing');
    expect(seatModeFromEffectiveMode('readonly_overflow')).toBe('readonly_overflow');
    expect(seatModeFromEffectiveMode('comment')).toBe('readonly_role');
    expect(seatModeFromEffectiveMode('view')).toBe('readonly_role');
  });

  test('re-exports shared collaboration contract from src/types/collaboration.ts', () => {
    expect(srcCollabReexport.CollabFrameType).toEqual(CollabFrameType);
    expect(srcCollabReexport.canEditBoard('editor')).toBe(true);
    expect(srcCollabReexport.COLLABORATOR_PALETTE).toHaveLength(8);
  });
});

describe('Binary frame protocol & CollaboratorPresence contract', () => {
  test('encodes and decodes 0x00~0x03 multiplexed frames cleanly', () => {
    expect(CollabFrameType.BOARD_SYNC).toBe(0x00);
    expect(CollabFrameType.AWARENESS).toBe(0x01);
    expect(CollabFrameType.ARTICLE_SYNC).toBe(0x02);
    expect(CollabFrameType.CONTROL).toBe(0x03);
    expect(isCollabFrameType(0x00)).toBe(true);
    expect(isCollabFrameType(0x03)).toBe(true);
    expect(isCollabFrameType(0x04)).toBe(false);

    const prefixed = encodePrefixedFrame(CollabFrameType.BOARD_SYNC, new Uint8Array([1, 2, 3]));
    expect(Array.from(prefixed)).toEqual([0x00, 1, 2, 3]);

    const articleFrame = encodeArticleSyncFrame('art_123', new Uint8Array([9, 8, 7]));
    const decodedArticle = decodeArticleSyncFrame(articleFrame);
    expect(decodedArticle?.articleId).toBe('art_123');
    expect(Array.from(decodedArticle?.payload ?? [])).toEqual([9, 8, 7]);

    const controlEvent: CollabControlEvent = {
      type: 'session_ready',
      boardId: 'board_1',
      boardOwnerId: 'org_1',
      role: 'editor',
      seatMode: 'editing',
      effectiveMode: 'edit',
      seatCount: 2,
      seatLimit: 3,
      isPremium: false,
    };
    const encodedControl = encodeControlFrame(controlEvent);
    expect(encodedControl[0]).toBe(CollabFrameType.CONTROL);
    expect(decodeControlFrame(encodedControl)).toEqual(controlEvent);
    expect(decodeControlFrame(new Uint8Array([0x00, 123]))).toBeNull();
  });

  test('assigns deterministic, collision-resistant high-contrast collaborator colors', () => {
    const first = assignCollaboratorColor('user_alice');
    const repeat = assignCollaboratorColor('user_alice');
    expect(first).toEqual(repeat);
    expect(COLLABORATOR_PALETTE.map((c) => c.hex)).toContain(first.hex);

    // Collision avoidance when another peer already uses that color
    const nonColliding = assignCollaboratorColor('user_alice', [first.hex]);
    expect(nonColliding.hex).not.toBe(first.hex);

    const presence: CollaboratorPresence = {
      userId: 'user_alice',
      displayName: 'Alice',
      avatarUrl: null,
      color: first.hex,
      role: 'editor',
      seatMode: 'editing',
      actorType: 'human',
      cursor: { x: 120, y: 240 },
      selectedShapeIds: ['shape_1'],
      viewport: { x: 0, y: 0, scale: 1 },
    };
    expect(presence.actorType).toBe('human');
  });
});

describe('SecurityHeaders CSP connect-src for WebSockets', () => {
  test('allows wss: in production and wss: + ws: in dev/test environments', async () => {
    const prodPolicy = buildContentSecurityPolicy({ NODE_ENV: 'production' });
    const prodConnect = prodPolicy
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('connect-src '))!;
    expect(prodConnect).toContain('wss:');
    expect(prodConnect.split(/\s+/)).not.toContain('ws:');

    const testPolicy = buildContentSecurityPolicy({ NODE_ENV: 'test' });
    const testConnect = testPolicy
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('connect-src '))!;
    expect(testConnect).toContain('wss:');
    expect(testConnect).toContain('ws:');

    const app = new Hono();
    app.use('*', securityHeaders);
    app.get('/health', (c) => c.json({ ok: true }));
    const res = await app.request('/health');
    expect(res.headers.get('Content-Security-Policy')).toContain('wss:');
  });
});

describe('Yjs + TipTap v3 + y-protocols + fractional-indexing compatibility smoke tests', () => {
  test('merges concurrent Y.Doc updates cleanly via y-protocols/sync and fractional-indexing', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();

    const keys = generateNKeysBetween(null, null, 2);
    const betweenKey = generateKeyBetween(keys[0], keys[1]);
    expect(keys[0] < betweenKey && betweenKey < keys[1]).toBe(true);

    docA.transact(() => {
      const shapes = docA.getMap<Y.Map<unknown>>('shapes');
      const rect = new Y.Map<unknown>();
      rect.set('id', 'rect_1');
      rect.set('x', 100);
      rect.set('_z', keys[0]);
      shapes.set('rect_1', rect);
    }, 'LOCAL_USER');

    // Sync docA -> docB using y-protocols/sync
    const encoder = encoding.createEncoder();
    syncProtocol.writeSyncStep2(encoder, docA);
    const decoder = decoding.createDecoder(encoding.toUint8Array(encoder));
    const replyEncoder = encoding.createEncoder();
    syncProtocol.readSyncMessage(decoder, replyEncoder, docB, 'REMOTE_WS');

    // Concurrent edit on different properties in docA and docB
    docA.transact(() => {
      docA.getMap<Y.Map<unknown>>('shapes').get('rect_1')?.set('x', 220);
    }, 'LOCAL_USER');
    docB.transact(() => {
      docB.getMap<Y.Map<unknown>>('shapes').get('rect_1')?.set('fill', '#2563EB');
    }, 'LOCAL_USER');

    const updateA = Y.encodeStateAsUpdate(docA, Y.encodeStateVector(docB));
    const updateB = Y.encodeStateAsUpdate(docB, Y.encodeStateVector(docA));
    Y.applyUpdate(docB, updateA, 'REMOTE_WS');
    Y.applyUpdate(docA, updateB, 'REMOTE_WS');

    expect(docA.getMap<Y.Map<unknown>>('shapes').get('rect_1')?.get('x')).toBe(220);
    expect(docA.getMap<Y.Map<unknown>>('shapes').get('rect_1')?.get('fill')).toBe('#2563EB');
    expect(docB.getMap<Y.Map<unknown>>('shapes').get('rect_1')?.get('x')).toBe(220);
    expect(docB.getMap<Y.Map<unknown>>('shapes').get('rect_1')?.get('fill')).toBe('#2563EB');

    const awareness = new awarenessProtocol.Awareness(docA);
    awareness.setLocalStateField('user', { name: 'Alice', color: '#2563EB' });
    const awarenessPayload = awarenessProtocol.encodeAwarenessUpdate(awareness, [docA.clientID]);
    expect(awarenessPayload.byteLength).toBeGreaterThan(0);
    awareness.destroy();
    docA.destroy();
    docB.destroy();
  });

  test('instantiates TipTap v3 Collaboration + CollaborationCaret + y-tiptap without version conflicts', () => {
    const ydoc = new Y.Doc();
    const awareness = new awarenessProtocol.Awareness(ydoc);
    const mockProvider = { awareness };

    const extensions = [
      StarterKit.configure({ undoRedo: false }),
      Collaboration.configure({ document: ydoc, field: 'default' }),
      CollaborationCaret.configure({
        provider: mockProvider,
        user: { name: 'Alice', color: '#2563EB' },
      }),
    ];

    const schema = getSchema(extensions);
    expect(schema.nodes.doc).toBeDefined();
    expect(schema.nodes.paragraph).toBeDefined();

    const sampleJson = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hello multiplayer TipTap v3!' }],
        },
      ],
    };

    const hydratedDoc = prosemirrorJSONToYDoc(schema, sampleJson, 'default');
    const replicatedDoc = new Y.Doc();
    Y.applyUpdate(replicatedDoc, Y.encodeStateAsUpdate(hydratedDoc));
    const roundTripped = yDocToProsemirrorJSON(replicatedDoc, 'default');

    expect(roundTripped).toEqual(sampleJson);

    awareness.destroy();
    ydoc.destroy();
    hydratedDoc.destroy();
    replicatedDoc.destroy();
  });
});

describe('Drizzle multiplayer schema, migration 0017, and RLS helper integrity', () => {
  test('exports all new collaboration tables and extended columns on existing tables', () => {
    expect(getTableConfig(boardYjsDocs).name).toBe('board_yjs_docs');
    expect(getTableConfig(boardYjsDocs).columns.map((c) => c.name)).toEqual([
      'board_owner_id',
      'doc_type',
      'doc_id',
      'state_data',
      'state_vector',
      'compacted_seq',
      'schema_version',
      'updated_at',
    ]);

    expect(getTableConfig(boardYjsUpdates).name).toBe('board_yjs_updates');
    expect(getTableConfig(boardYjsUpdates).columns.map((c) => c.name)).toContain('update_data');

    expect(getTableConfig(boardMembers).name).toBe('board_members');
    expect(getTableConfig(boardMembers).columns.map((c) => c.name)).toEqual(
      expect.arrayContaining(['member_id', 'board_owner_id', 'board_id', 'member_user_id', 'invited_email', 'role', 'status']),
    );

    expect(getTableConfig(boardShareLinks).name).toBe('board_share_links');
    expect(getTableConfig(boardShareLinks).columns.map((c) => c.name)).toEqual(
      expect.arrayContaining(['link_id', 'share_token', 'role', 'require_auth', 'expires_at', 'revoked_at']),
    );

    expect(getTableConfig(boardDrafts).name).toBe('board_drafts');
    expect(getTableConfig(boardDrafts).columns.map((c) => c.name)).toEqual(
      expect.arrayContaining(['draft_id', 'base_revision', 'base_snapshot', 'draft_snapshot', 'status', 'actor_type', 'review_note']),
    );

    // Extended legacy tables
    expect(getTableConfig(boardVersions).columns.map((c) => c.name)).toEqual(
      expect.arrayContaining(['actor_type', 'actor_user_id', 'actor_name', 'change_summary', 'source_draft_id']),
    );
    expect(getTableConfig(workspaces).columns.map((c) => c.name)).toContain('default_member_role');
    expect(getTableConfig(apiTokens).columns.map((c) => c.name)).toContain('allow_direct_write');
    expect(getTableConfig(articles).columns.map((c) => c.name)).toContain('revision');
  });

  test('migration 0017_collab_and_harness.sql is registered in _journal.json and defines RLS functions & policies', () => {
    const repoRoot = resolve(import.meta.dir, '..');
    const journal = JSON.parse(
      readFileSync(resolve(repoRoot, 'drizzle/meta/_journal.json'), 'utf8'),
    ) as { entries: Array<{ idx: number; tag: string; when: number }> };

    const entry16 = journal.entries.find((e) => e.idx === 16);
    const entry17 = journal.entries.find((e) => e.idx === 17);
    expect(entry17).toBeDefined();
    expect(entry17?.tag).toBe('0017_collab_and_harness');
    expect(entry17!.when).toBeGreaterThan(entry16!.when);

    const migrationSql = readFileSync(
      resolve(repoRoot, 'drizzle/0017_collab_and_harness.sql'),
      'utf8',
    );
    for (const requiredSnippet of [
      'CREATE TABLE "board_yjs_docs"',
      'CREATE TABLE "board_yjs_updates"',
      'CREATE TABLE "board_members"',
      'CREATE TABLE "board_share_links"',
      'CREATE TABLE "board_drafts"',
      'CREATE OR REPLACE FUNCTION public.can_access_board',
      'CREATE OR REPLACE FUNCTION public.can_comment_board',
      'ALTER TABLE "board_yjs_docs" ENABLE ROW LEVEL SECURITY',
      'ON "board_files"',
      'ON "api_tokens"',
      'ON "board_versions"',
      'ON "board_comments"',
      'ON "board_drafts"',
    ]) {
      expect(migrationSql).toContain(requiredSnippet);
    }
    // Must stay non-FORCE RLS for owner/superuser & Neon compatibility
    expect(migrationSql).not.toContain('FORCE ROW LEVEL SECURITY');
  });

  test('withRlsContext executes transaction-local set_config before running callback', async () => {
    const executedQueries: unknown[] = [];
    const mockDb = {
      async transaction<T>(cb: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>) {
        return cb({
          async execute(query: unknown) {
            executedQueries.push(query);
            return { rows: [] };
          },
        });
      },
    };

    const ctx = buildRlsContextFromAuth(
      { dataOwnerId: 'org_1', actorUserId: 'user_1', orgId: 'org_1' },
      { shareToken: 'sh_abc123' },
    );
    expect(ctx).toEqual({
      ownerId: 'org_1',
      actorUserId: 'user_1',
      actorOrgId: 'org_1',
      shareToken: 'sh_abc123',
    });

    const result = await withRlsContext(
      ctx,
      async () => 'ok-in-tx',
      mockDb as never,
    );
    expect(result).toBe('ok-in-tx');
    expect(executedQueries).toHaveLength(1);
  });
});
