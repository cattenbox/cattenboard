import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { applyRlsContext, type DbRlsContext, type SqlExecutor } from '../server/db/rls';

const MIGRATION_0017_PATH = resolve(import.meta.dir, '../drizzle/0017_collab_and_harness.sql');
const DRIZZLE_DIR = resolve(import.meta.dir, '../drizzle');

describe('PR #70 PostgreSQL RLS — Static Contract & applyRlsContext Invariants', () => {
  test('applyRlsContext never populates app.user_id with an organization ID', async () => {
    const capturedQueries: unknown[] = [];
    const mockTx: SqlExecutor = {
      execute: (async (query: unknown) => {
        capturedQueries.push(query);
        return { rows: [] };
      }) as SqlExecutor['execute'],
    };

    const orgCtx: DbRlsContext = {
      ownerId: 'org_acme',
      actorUserId: 'user_viewer_1',
      actorOrgId: 'org_acme',
      orgRole: 'viewer',
      userEmail: 'Viewer@Acme.com',
      emailVerified: true,
    };
    await applyRlsContext(mockTx, orgCtx);

    expect(capturedQueries).toHaveLength(1);
    const serialized = JSON.stringify(capturedQueries[0]);
    // Verify user_viewer_1 is passed for app.user_id / app.actor_user_id and org_acme only for org settings
    expect(serialized).toContain('user_viewer_1');
    expect(serialized).toContain('org_acme');
    expect(serialized).toContain('viewer@acme.com');

    // Also test when actorOrgId is omitted but ownerId starts with org_ -> must NOT leak into app.user_id
    capturedQueries.length = 0;
    await applyRlsContext(mockTx, { ownerId: 'org_secret_tenant' });
    const serializedNoActor = JSON.stringify(capturedQueries[0]);
    expect(serializedNoActor).not.toContain('org_secret_tenant');
  });

  test('0017_collab_and_harness.sql defines SECURITY DEFINER search_path helpers, partial unique indexes, board_files.board_id, and non-FORCE RLS', () => {
    const sqlText = readFileSync(MIGRATION_0017_PATH, 'utf8');
    expect(sqlText).not.toMatch(/FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
    expect(sqlText).toContain('SECURITY DEFINER');
    expect(sqlText).toContain('SET search_path = public, pg_temp');
    expect(sqlText).toContain('board_files');
    expect(sqlText).toContain('ALTER TABLE "board_files" ADD COLUMN "board_id" text');
    expect(sqlText).toContain('WHERE ("status" <> \'revoked\' AND "member_user_id" IS NOT NULL)');
    expect(sqlText).toContain('WHERE ("status" <> \'revoked\' AND "invited_email" IS NOT NULL)');
    expect(sqlText).toContain('rls_actor_org_id');
    expect(sqlText).toContain('can_access_board');
    expect(sqlText).toContain('can_access_article');
  });
});

const LIVE_DB_URL = process.env.TEST_RLS_DATABASE_URL?.trim();

async function runInRlsTx<T>(
  client: Client,
  settings: Record<string, string>,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  try {
    await client.query(
      `SELECT
         set_config('app.user_id', $1, true),
         set_config('app.actor_user_id', $2, true),
         set_config('app.org_id', $3, true),
         set_config('app.actor_org_id', $4, true),
         set_config('app.org_role', $5, true),
         set_config('app.user_email', $6, true),
         set_config('app.email_verified', $7, true),
         set_config('app.share_token', $8, true),
         set_config('app.system_bypass', $9, true)`,
      [
        settings.userId ?? '',
        settings.actorUserId ?? '',
        settings.orgId ?? '',
        settings.actorOrgId ?? settings.orgId ?? '',
        settings.orgRole ?? '',
        settings.userEmail ?? '',
        settings.emailVerified ?? 'false',
        settings.shareToken ?? '',
        settings.systemBypass ?? 'false',
      ],
    );
    const result = await fn();
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

if (LIVE_DB_URL) {
  describe('PR #70 Live PostgreSQL RLS Enforcement (Non-Superuser Role)', () => {
    test('enforces org isolation, viewer read-only, board_files scoping, owner-only delete, share-link gates, verified invite activation, and partial unique indexes', async () => {
      const admin = new Client({ connectionString: LIVE_DB_URL });
      await admin.connect();

      const rlsRoleName = 'app_rls_verify_user';
      const rlsRolePass = 'rls_verify_pass_123';
      let rlsClient: Client | null = null;

      try {
        // 1. Apply all drizzle migrations in order cleanly
        const sqlFiles = readdirSync(DRIZZLE_DIR)
          .filter((f) => f.endsWith('.sql'))
          .sort();
        for (const file of sqlFiles) {
          const content = readFileSync(resolve(DRIZZLE_DIR, file), 'utf8');
          const statements = content
            .split('--> statement-breakpoint')
            .map((s) => s.trim())
            .filter(Boolean);
          for (const stmt of statements) {
            await admin.query(stmt);
          }
        }

        // 2. Create non-superuser, NOBYPASSRLS role and grant table/function permissions
        await admin.query(`
          DO $$
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${rlsRoleName}') THEN
              CREATE ROLE ${rlsRoleName} LOGIN PASSWORD '${rlsRolePass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
            END IF;
          END
          $$;
        `);
        await admin.query(`GRANT USAGE ON SCHEMA public TO ${rlsRoleName}`);
        await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${rlsRoleName}`);
        await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${rlsRoleName}`);
        await admin.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${rlsRoleName}`);

        // 3. Seed multi-tenant test data as admin
        await admin.query(`
          INSERT INTO workspaces (user_id, workspace_id, name, default_member_role)
          VALUES ('org_1', 'org_1', 'Org One', 'editor'),
                 ('org_2', 'org_2', 'Org Two', 'editor')
          ON CONFLICT DO NOTHING;
        `);
        await admin.query(`
          INSERT INTO boards (user_id, workspace_id, project_id, board_id, name, snapshot, revision)
          VALUES
            ('org_1', 'org_1', 'default', 'board_a', 'Board A', '{"boardId":"board_a","shapes":[]}'::jsonb, 1),
            ('org_1', 'org_1', 'default', 'board_b', 'Board B', '{"boardId":"board_b","shapes":[]}'::jsonb, 1),
            ('org_2', 'org_2', 'default', 'board_c', 'Org2 Board', '{"boardId":"board_c","shapes":[]}'::jsonb, 1)
          ON CONFLICT DO NOTHING;
        `);
        await admin.query(`
          INSERT INTO articles (user_id, workspace_id, project_id, article_id, board_id, title, excerpt, content, html, revision)
          VALUES
            ('org_1', 'org_1', 'default', 'art_a', 'board_a', 'Art A', '', '{}'::jsonb, '<p>A</p>', 1),
            ('org_1', 'org_1', 'default', 'art_b', 'board_b', 'Art B', '', '{}'::jsonb, '<p>B</p>', 1)
          ON CONFLICT DO NOTHING;
        `);
        await admin.query(`
          INSERT INTO board_files (owner_id, board_id, file_id, mime_type, byte_size, sha256)
          VALUES
            ('org_1', 'board_a', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'image/png', 10, 'sha_a'),
            ('org_1', 'board_b', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'image/png', 10, 'sha_b')
          ON CONFLICT DO NOTHING;
        `);
        await admin.query(`
          INSERT INTO board_members (member_id, board_owner_id, board_id, member_user_id, invited_email, role, status, invited_by)
          VALUES
            ('mem_ext_a', 'org_1', 'board_a', 'user_ext_editor', 'ext@co.com', 'editor', 'active', 'user_admin'),
            ('mem_pending', 'org_1', 'board_a', NULL, 'invitee@co.com', 'commenter', 'pending', 'user_admin'),
            ('mem_revoked', 'org_1', 'board_a', 'user_old', 'old@co.com', 'editor', 'revoked', 'user_admin')
          ON CONFLICT DO NOTHING;
        `);
        await admin.query(`
          INSERT INTO board_share_links (link_id, board_owner_id, board_id, share_token, role, require_auth, include_articles, created_by)
          VALUES
            ('link_anon_no_art', 'org_1', 'board_a', 'tok_anon_no_art', 'viewer', false, false, 'user_admin'),
            ('link_auth_art', 'org_1', 'board_a', 'tok_auth_art', 'editor', true, true, 'user_admin')
          ON CONFLICT DO NOTHING;
        `);

        // Connect as non-superuser RLS role
        const parsedUrl = new URL(LIVE_DB_URL);
        parsedUrl.username = rlsRoleName;
        parsedUrl.password = rlsRolePass;
        rlsClient = new Client({ connectionString: parsedUrl.toString() });
        await rlsClient.connect();

        // TEST 1: Passing org_1 in app.user_id MUST NOT bypass org RLS!
        const spoofedOrgBoards = await runInRlsTx(rlsClient, { userId: 'org_1', actorUserId: 'org_1' }, async () => {
          const res = await rlsClient!.query('SELECT board_id FROM boards');
          return res.rows;
        });
        expect(spoofedOrgBoards).toHaveLength(0);

        // TEST 2: Org viewer can SELECT org_1 boards & articles, CANNOT UPDATE or DELETE!
        const viewerBoards = await runInRlsTx(
          rlsClient,
          { userId: 'user_v', actorUserId: 'user_v', orgId: 'org_1', orgRole: 'viewer' },
          async () => {
            const sel = await rlsClient!.query('SELECT board_id FROM boards ORDER BY board_id');
            const upd = await rlsClient!.query("UPDATE boards SET name = 'Hacked' WHERE board_id = 'board_a' RETURNING board_id");
            const del = await rlsClient!.query("DELETE FROM boards WHERE board_id = 'board_a' RETURNING board_id");
            return { sel: sel.rows.map((r) => r.board_id), updCount: upd.rowCount, delCount: del.rowCount };
          },
        );
        expect(viewerBoards.sel).toEqual(['board_a', 'board_b']);
        expect(viewerBoards.updCount).toBe(0);
        expect(viewerBoards.delCount).toBe(0);

        // TEST 3: External single-board editor on board_a can SELECT & UPDATE board_a & board_a's files,
        // CANNOT see board_b or board_b's files, and CANNOT DELETE board_a!
        const extResult = await runInRlsTx(
          rlsClient,
          { userId: 'user_ext_editor', actorUserId: 'user_ext_editor' },
          async () => {
            const seenBoards = await rlsClient!.query('SELECT board_id FROM boards ORDER BY board_id');
            const seenFiles = await rlsClient!.query('SELECT file_id, board_id FROM board_files ORDER BY file_id');
            const updA = await rlsClient!.query("UPDATE boards SET name = 'Board A Edited' WHERE board_id = 'board_a' RETURNING board_id");
            const delA = await rlsClient!.query("DELETE FROM boards WHERE board_id = 'board_a' RETURNING board_id");
            return {
              boards: seenBoards.rows.map((r) => r.board_id),
              files: seenFiles.rows.map((r) => r.board_id),
              updCount: updA.rowCount,
              delCount: delA.rowCount,
            };
          },
        );
        expect(extResult.boards).toEqual(['board_a']);
        expect(extResult.files).toEqual(['board_a']);
        expect(extResult.updCount).toBe(1);
        expect(extResult.delCount).toBe(0);

        // TEST 4: Share link require_auth & include_articles enforcement on boards + articles!
        // Anonymous with tok_auth_art (require_auth=true) -> 0 boards, 0 articles!
        const anonRequireAuth = await runInRlsTx(
          rlsClient,
          { shareToken: 'tok_auth_art' },
          async () => {
            const b = await rlsClient!.query('SELECT board_id FROM boards');
            const a = await rlsClient!.query('SELECT article_id FROM articles');
            return { b: b.rows.length, a: a.rows.length };
          },
        );
        expect(anonRequireAuth).toEqual({ b: 0, a: 0 });

        // Anonymous with tok_anon_no_art (require_auth=false, include_articles=false) -> sees board_a, 0 articles!
        const anonNoArt = await runInRlsTx(
          rlsClient,
          { shareToken: 'tok_anon_no_art' },
          async () => {
            const b = await rlsClient!.query('SELECT board_id FROM boards');
            const a = await rlsClient!.query('SELECT article_id FROM articles');
            return { b: b.rows.map((r) => r.board_id), a: a.rows.map((r) => r.article_id) };
          },
        );
        expect(anonNoArt).toEqual({ b: ['board_a'], a: [] });

        // Signed-in with tok_auth_art (require_auth=true, include_articles=true) -> sees board_a and ONLY art_a (NOT art_b)!
        const authedWithArt = await runInRlsTx(
          rlsClient,
          { userId: 'user_guest', actorUserId: 'user_guest', shareToken: 'tok_auth_art' },
          async () => {
            const b = await rlsClient!.query('SELECT board_id FROM boards');
            const a = await rlsClient!.query('SELECT article_id FROM articles');
            return { b: b.rows.map((r) => r.board_id), a: a.rows.map((r) => r.article_id) };
          },
        );
        expect(authedWithArt).toEqual({ b: ['board_a'], a: ['art_a'] });

        // TEST 5: Pending invite activation requires email_verified='true' AND blocks role escalation!
        const unverifiedSee = await runInRlsTx(
          rlsClient,
          { userId: 'user_fake', actorUserId: 'user_fake', userEmail: 'invitee@co.com', emailVerified: 'false' },
          async () => (await rlsClient!.query("SELECT member_id FROM board_members WHERE member_id = 'mem_pending'")).rows,
        );
        expect(unverifiedSee).toHaveLength(0);

        // Verified invitee attempting role escalation ('commenter' -> 'owner') MUST fail RLS WITH CHECK!
        let escalationFailed = false;
        try {
          await runInRlsTx(
            rlsClient,
            { userId: 'user_new', actorUserId: 'user_new', userEmail: 'invitee@co.com', emailVerified: 'true' },
            async () => {
              await rlsClient!.query(
                "UPDATE board_members SET status = 'active', member_user_id = 'user_new', role = 'owner' WHERE member_id = 'mem_pending'",
              );
            },
          );
        } catch {
          escalationFailed = true;
        }
        expect(escalationFailed).toBe(true);

        // Verified invitee activating with unchanged role ('commenter') SUCCEEDS!
        const activatedCount = await runInRlsTx(
          rlsClient,
          { userId: 'user_new', actorUserId: 'user_new', userEmail: 'invitee@co.com', emailVerified: 'true' },
          async () => {
            const res = await rlsClient!.query(
              "UPDATE board_members SET status = 'active', member_user_id = 'user_new' WHERE member_id = 'mem_pending' RETURNING member_id",
            );
            return res.rowCount;
          },
        );
        expect(activatedCount).toBe(1);

        // TEST 6: Partial unique index allows re-inviting revoked user_old / old@co.com!
        await admin.query(`
          INSERT INTO board_members (member_id, board_owner_id, board_id, member_user_id, invited_email, role, status, invited_by)
          VALUES ('mem_reinvited', 'org_1', 'board_a', 'user_old', 'old@co.com', 'viewer', 'active', 'user_admin');
        `);
        const reinvited = await admin.query("SELECT status, role FROM board_members WHERE member_id = 'mem_reinvited'");
        expect(reinvited.rows[0]).toEqual({ status: 'active', role: 'viewer' });

        // TEST 7: Org owner CAN DELETE board_b in org_1 (and NOT org_2's board_c)!
        const ownerDel = await runInRlsTx(
          rlsClient,
          { userId: 'user_admin', actorUserId: 'user_admin', orgId: 'org_1', orgRole: 'owner' },
          async () => {
            const delOwn = await rlsClient!.query("DELETE FROM boards WHERE board_id = 'board_b' RETURNING board_id");
            const delOther = await rlsClient!.query("DELETE FROM boards WHERE board_id = 'board_c' RETURNING board_id");
            return { own: delOwn.rowCount, other: delOther.rowCount };
          },
        );
        expect(ownerDel).toEqual({ own: 1, other: 0 });
      } finally {
        if (rlsClient) await rlsClient.end().catch(() => {});
        await admin.end().catch(() => {});
      }
    });
  });
}
