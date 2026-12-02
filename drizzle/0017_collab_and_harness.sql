-- ── Extend existing tables (zero-downtime safe defaults) ──
ALTER TABLE "workspaces" ADD COLUMN "default_member_role" text DEFAULT 'editor' NOT NULL;
--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "allow_direct_write" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "board_files" ADD COLUMN "board_id" text;
--> statement-breakpoint
CREATE INDEX "board_files_owner_board_idx" ON "board_files" USING btree ("owner_id","board_id");
--> statement-breakpoint
ALTER TABLE "board_versions" ADD COLUMN "actor_type" text DEFAULT 'human' NOT NULL;
--> statement-breakpoint
ALTER TABLE "board_versions" ADD COLUMN "actor_user_id" text;
--> statement-breakpoint
ALTER TABLE "board_versions" ADD COLUMN "actor_name" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "board_versions" ADD COLUMN "change_summary" jsonb;
--> statement-breakpoint
ALTER TABLE "board_versions" ADD COLUMN "source_draft_id" text;
--> statement-breakpoint

-- ── New collaboration & AI Harness tables ──
CREATE TABLE "board_yjs_docs" (
	"board_owner_id" text NOT NULL,
	"doc_type" text NOT NULL,
	"doc_id" text NOT NULL,
	"state_data" "bytea" NOT NULL,
	"state_vector" "bytea" NOT NULL,
	"compacted_seq" integer DEFAULT 0 NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_yjs_docs_board_owner_id_doc_type_doc_id_pk" PRIMARY KEY("board_owner_id","doc_type","doc_id")
);
--> statement-breakpoint
CREATE TABLE "board_yjs_updates" (
	"update_id" text PRIMARY KEY NOT NULL,
	"board_owner_id" text NOT NULL,
	"doc_type" text NOT NULL,
	"doc_id" text NOT NULL,
	"seq" integer NOT NULL,
	"update_data" "bytea" NOT NULL,
	"actor_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "board_yjs_updates_doc_seq_idx" ON "board_yjs_updates" USING btree ("board_owner_id","doc_type","doc_id","seq");
--> statement-breakpoint
CREATE TABLE "board_members" (
	"member_id" text PRIMARY KEY NOT NULL,
	"board_owner_id" text NOT NULL,
	"board_id" text NOT NULL,
	"member_user_id" text,
	"invited_email" text,
	"role" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"invite_token_hash" text,
	"invited_by" text NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "board_members_board_user_unique" ON "board_members" USING btree ("board_owner_id","board_id","member_user_id") WHERE ("status" <> 'revoked' AND "member_user_id" IS NOT NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX "board_members_board_email_unique" ON "board_members" USING btree ("board_owner_id","board_id",lower("invited_email")) WHERE ("status" <> 'revoked' AND "invited_email" IS NOT NULL);
--> statement-breakpoint
CREATE INDEX "board_members_board_email_idx" ON "board_members" USING btree ("board_owner_id","board_id","invited_email");
--> statement-breakpoint
CREATE INDEX "board_members_user_boards_idx" ON "board_members" USING btree ("member_user_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX "board_members_invite_token_unique" ON "board_members" USING btree ("invite_token_hash");
--> statement-breakpoint
CREATE TABLE "board_share_links" (
	"link_id" text PRIMARY KEY NOT NULL,
	"board_owner_id" text NOT NULL,
	"board_id" text NOT NULL,
	"share_token" text NOT NULL,
	"role" text NOT NULL,
	"require_auth" boolean DEFAULT true NOT NULL,
	"include_articles" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "board_share_links_token_unique" ON "board_share_links" USING btree ("share_token");
--> statement-breakpoint
CREATE INDEX "board_share_links_board_idx" ON "board_share_links" USING btree ("board_owner_id","board_id");
--> statement-breakpoint
CREATE TABLE "board_drafts" (
	"draft_id" text PRIMARY KEY NOT NULL,
	"board_owner_id" text NOT NULL,
	"board_id" text NOT NULL,
	"base_revision" integer NOT NULL,
	"base_snapshot" jsonb NOT NULL,
	"draft_snapshot" jsonb NOT NULL,
	"article_diffs" jsonb,
	"title" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'editing' NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"actor_name" text DEFAULT '' NOT NULL,
	"layout_report" jsonb,
	"review_note" text,
	"merged_version_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "board_drafts_board_status_idx" ON "board_drafts" USING btree ("board_owner_id","board_id","status","created_at");
--> statement-breakpoint

-- ── Enable RLS (non-FORCE, compatible with owner/superuser connections and Neon pooler) ──
ALTER TABLE "board_yjs_docs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "board_yjs_updates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "board_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "board_share_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "board_drafts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- ── Multi-collaborator RLS helper functions (transaction-local SET LOCAL settings) ──
-- Security invariants:
--   1. All SECURITY DEFINER helpers lock search_path to `public, pg_temp`.
--   2. `app.user_id = orgId` NEVER grants tenant-wide org access; org access requires
--      verified `(app.org_id, app.org_role)` where `org_role` satisfies the action level.
--   3. Background system tasks must explicitly opt in via transaction-local `app.system_bypass = 'true'`.

CREATE OR REPLACE FUNCTION public.rls_role_rank(role_name text)
RETURNS integer
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
	SELECT CASE lower(COALESCE(role_name, ''))
		WHEN 'owner' THEN 4
		WHEN 'delete' THEN 4
		WHEN 'editor' THEN 3
		WHEN 'edit' THEN 3
		WHEN 'commenter' THEN 2
		WHEN 'comment' THEN 2
		WHEN 'viewer' THEN 1
		WHEN 'view' THEN 1
		ELSE 0
	END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.rls_actor_user_id()
RETURNS text
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
	SELECT COALESCE(
		NULLIF(current_setting('app.actor_user_id', true), ''),
		NULLIF(current_setting('app.user_id', true), '')
	);
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.rls_actor_org_id()
RETURNS text
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
	SELECT COALESCE(
		NULLIF(current_setting('app.org_id', true), ''),
		NULLIF(current_setting('app.actor_org_id', true), '')
	);
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.rls_system_bypass()
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
	SELECT current_setting('app.system_bypass', true) = 'true';
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.can_access_workspace(
	target_owner_id text,
	required_level text DEFAULT 'view'
) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_actor text;
	v_org text;
	v_org_role text;
	v_required_rank integer;
BEGIN
	IF public.rls_system_bypass() THEN
		RETURN true;
	END IF;

	v_actor := public.rls_actor_user_id();
	v_org := public.rls_actor_org_id();
	v_org_role := NULLIF(current_setting('app.org_role', true), '');
	v_required_rank := public.rls_role_rank(required_level);

	-- Personal workspace: owner matches authenticated actor (never matches org_* tenants).
	IF target_owner_id NOT LIKE 'org_%' AND v_actor IS NOT NULL AND target_owner_id = v_actor THEN
		RETURN true;
	END IF;

	-- Organization workspace: requires verified org_id AND org_role meeting required_level.
	IF target_owner_id LIKE 'org_%' AND v_org IS NOT NULL AND v_org = target_owner_id THEN
		RETURN public.rls_role_rank(v_org_role) >= v_required_rank;
	END IF;

	RETURN false;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.can_access_board(
	target_owner_id text,
	target_board_id text,
	required_level text DEFAULT 'view'
) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_actor text;
	v_member_role text;
	v_required_rank integer;
BEGIN
	IF public.rls_system_bypass() THEN
		RETURN true;
	END IF;

	v_actor := public.rls_actor_user_id();
	v_required_rank := public.rls_role_rank(required_level);

	-- 1. Explicit active per-board membership takes precedence (including downgrades for org members).
	IF v_actor IS NOT NULL THEN
		SELECT m.role INTO v_member_role
		FROM public.board_members m
		WHERE m.board_owner_id = target_owner_id
			AND m.board_id = target_board_id
			AND m.member_user_id = v_actor
			AND m.status = 'active'
		LIMIT 1;

		IF v_member_role IS NOT NULL THEN
			RETURN public.rls_role_rank(v_member_role) >= v_required_rank;
		END IF;
	END IF;

	-- 2. Internal workspace / personal owner access (role-gated).
	IF public.can_access_workspace(target_owner_id, required_level) THEN
		RETURN true;
	END IF;

	-- 3. Share links can never grant owner/delete privileges.
	IF v_required_rank >= 4 THEN
		RETURN false;
	END IF;

	RETURN EXISTS (
		SELECT 1
		FROM public.board_share_links l
		WHERE l.board_owner_id = target_owner_id
			AND l.board_id = target_board_id
			AND l.share_token = NULLIF(current_setting('app.share_token', true), '')
			AND l.revoked_at IS NULL
			AND (l.expires_at IS NULL OR l.expires_at > now())
			AND (NOT l.require_auth OR v_actor IS NOT NULL)
			AND (l.role = 'viewer' OR v_actor IS NOT NULL)
			AND public.rls_role_rank(l.role) >= v_required_rank
	);
END;
$$;
--> statement-breakpoint

-- Backward-compatible boolean overload for callers passing `require_write boolean`.
CREATE OR REPLACE FUNCTION public.can_access_board(
	target_owner_id text,
	target_board_id text,
	require_write boolean
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
	SELECT public.can_access_board(
		target_owner_id,
		target_board_id,
		CASE WHEN require_write THEN 'edit' ELSE 'view' END
	);
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.can_comment_board(
	target_owner_id text,
	target_board_id text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
	SELECT public.can_access_board(target_owner_id, target_board_id, 'comment');
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.can_access_article(
	target_owner_id text,
	target_board_id text,
	required_level text DEFAULT 'view'
) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_actor text;
	v_member_role text;
	v_required_rank integer;
BEGIN
	IF public.rls_system_bypass() THEN
		RETURN true;
	END IF;

	-- Standalone articles (`board_id IS NULL`) are accessible ONLY to workspace members,
	-- never to single-board guests or share links.
	IF target_board_id IS NULL THEN
		RETURN public.can_access_workspace(target_owner_id, required_level);
	END IF;

	v_actor := public.rls_actor_user_id();
	v_required_rank := public.rls_role_rank(required_level);

	-- 1. Explicit active board member (takes precedence, including downgrades).
	IF v_actor IS NOT NULL THEN
		SELECT m.role INTO v_member_role
		FROM public.board_members m
		WHERE m.board_owner_id = target_owner_id
			AND m.board_id = target_board_id
			AND m.member_user_id = v_actor
			AND m.status = 'active'
		LIMIT 1;

		IF v_member_role IS NOT NULL THEN
			RETURN public.rls_role_rank(v_member_role) >= v_required_rank;
		END IF;
	END IF;

	-- 2. Internal workspace access.
	IF public.can_access_workspace(target_owner_id, required_level) THEN
		RETURN true;
	END IF;

	-- 3. Share links MUST explicitly enable `include_articles = true` and satisfy `require_auth`.
	IF v_required_rank >= 4 THEN
		RETURN false;
	END IF;

	RETURN EXISTS (
		SELECT 1
		FROM public.board_share_links l
		WHERE l.board_owner_id = target_owner_id
			AND l.board_id = target_board_id
			AND l.share_token = NULLIF(current_setting('app.share_token', true), '')
			AND l.include_articles = true
			AND l.revoked_at IS NULL
			AND (l.expires_at IS NULL OR l.expires_at > now())
			AND (NOT l.require_auth OR v_actor IS NOT NULL)
			AND (l.role = 'viewer' OR v_actor IS NOT NULL)
			AND public.rls_role_rank(l.role) >= v_required_rank
	);
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.get_board_member_role(target_member_id text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
	SELECT m.role FROM public.board_members m WHERE m.member_id = target_member_id LIMIT 1;
$$;
--> statement-breakpoint

-- ── Split policies on existing `boards` table (DELETE strictly owner-only!) ──
DROP POLICY IF EXISTS "Users can access own boards" ON "boards";
--> statement-breakpoint
DROP POLICY IF EXISTS "Boards read by owner, collaborator, or public share" ON "boards";
--> statement-breakpoint
DROP POLICY IF EXISTS "Boards write by owner or editor collaborator" ON "boards";
--> statement-breakpoint
DROP POLICY IF EXISTS "Boards insert by workspace owner or editor" ON "boards";
--> statement-breakpoint
DROP POLICY IF EXISTS "Boards update by owner or editor collaborator" ON "boards";
--> statement-breakpoint
DROP POLICY IF EXISTS "Boards delete by owner only" ON "boards";
--> statement-breakpoint
CREATE POLICY "Boards read by owner, collaborator, or public share"
	ON "boards" FOR SELECT
	USING (
		public.can_access_board(user_id, board_id, 'view')
		OR (public_share_id IS NOT NULL AND shared_at IS NOT NULL)
	);
--> statement-breakpoint
CREATE POLICY "Boards insert by workspace owner or editor"
	ON "boards" FOR INSERT
	WITH CHECK (public.can_access_workspace(user_id, 'edit'));
--> statement-breakpoint
CREATE POLICY "Boards update by owner or editor collaborator"
	ON "boards" FOR UPDATE
	USING (public.can_access_board(user_id, board_id, 'edit'))
	WITH CHECK (public.can_access_board(user_id, board_id, 'edit'));
--> statement-breakpoint
CREATE POLICY "Boards delete by owner only"
	ON "boards" FOR DELETE
	USING (public.can_access_board(user_id, board_id, 'delete'));
--> statement-breakpoint

-- ── Split policies on `articles` (enforcing board_id + include_articles + require_auth) ──
DROP POLICY IF EXISTS "Users can access own articles" ON "articles";
--> statement-breakpoint
DROP POLICY IF EXISTS "Articles read by owner or board collaborator" ON "articles";
--> statement-breakpoint
DROP POLICY IF EXISTS "Articles write by owner or board editor" ON "articles";
--> statement-breakpoint
DROP POLICY IF EXISTS "Articles insert by owner or board editor" ON "articles";
--> statement-breakpoint
DROP POLICY IF EXISTS "Articles update by owner or board editor" ON "articles";
--> statement-breakpoint
DROP POLICY IF EXISTS "Articles delete by owner" ON "articles";
--> statement-breakpoint
CREATE POLICY "Articles read by owner or board collaborator"
	ON "articles" FOR SELECT
	USING (public.can_access_article(user_id, board_id, 'view'));
--> statement-breakpoint
CREATE POLICY "Articles insert by owner or board editor"
	ON "articles" FOR INSERT
	WITH CHECK (public.can_access_article(user_id, board_id, 'edit'));
--> statement-breakpoint
CREATE POLICY "Articles update by owner or board editor"
	ON "articles" FOR UPDATE
	USING (public.can_access_article(user_id, board_id, 'edit'))
	WITH CHECK (public.can_access_article(user_id, board_id, 'edit'));
--> statement-breakpoint
CREATE POLICY "Articles delete by owner"
	ON "articles" FOR DELETE
	USING (
		CASE
			WHEN board_id IS NULL THEN public.can_access_workspace(user_id, 'edit')
			ELSE public.can_access_article(user_id, board_id, 'delete')
		END
	);
--> statement-breakpoint

-- ── Backfill & tighten RLS policies on historical tables (0013–0016) ──
DROP POLICY IF EXISTS "Users can access own billing checkouts" ON "billing_checkouts";
--> statement-breakpoint
CREATE POLICY "Users can access own billing checkouts"
	ON "billing_checkouts" FOR ALL
	USING (public.can_access_workspace(user_id, 'owner'))
	WITH CHECK (public.can_access_workspace(user_id, 'owner'));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board files read by owner or collaborator" ON "board_files";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board files write by owner or editor collaborator" ON "board_files";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board files insert by owner or board editor" ON "board_files";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board files update by owner or board editor" ON "board_files";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board files delete by owner only" ON "board_files";
--> statement-breakpoint
CREATE POLICY "Board files read by owner or collaborator"
	ON "board_files" FOR SELECT
	USING (
		public.can_access_workspace(owner_id, 'view')
		OR (board_id IS NOT NULL AND public.can_access_board(owner_id, board_id, 'view'))
	);
--> statement-breakpoint
CREATE POLICY "Board files insert by owner or board editor"
	ON "board_files" FOR INSERT
	WITH CHECK (
		public.can_access_workspace(owner_id, 'edit')
		OR (board_id IS NOT NULL AND public.can_access_board(owner_id, board_id, 'edit'))
	);
--> statement-breakpoint
CREATE POLICY "Board files update by owner or board editor"
	ON "board_files" FOR UPDATE
	USING (
		public.can_access_workspace(owner_id, 'edit')
		OR (board_id IS NOT NULL AND public.can_access_board(owner_id, board_id, 'edit'))
	)
	WITH CHECK (
		public.can_access_workspace(owner_id, 'edit')
		OR (board_id IS NOT NULL AND public.can_access_board(owner_id, board_id, 'edit'))
	);
--> statement-breakpoint
CREATE POLICY "Board files delete by owner only"
	ON "board_files" FOR DELETE
	USING (
		public.can_access_workspace(owner_id, 'owner')
		OR (board_id IS NOT NULL AND public.can_access_board(owner_id, board_id, 'owner'))
	);
--> statement-breakpoint

DROP POLICY IF EXISTS "Users can access own api tokens" ON "api_tokens";
--> statement-breakpoint
CREATE POLICY "Users can access own api tokens"
	ON "api_tokens" FOR ALL
	USING (public.can_access_workspace(user_id, 'edit'))
	WITH CHECK (public.can_access_workspace(user_id, 'edit'));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board versions read by owner or collaborator" ON "board_versions";
--> statement-breakpoint
CREATE POLICY "Board versions read by owner or collaborator"
	ON "board_versions" FOR SELECT
	USING (public.can_access_board(user_id, board_id, 'view'));
--> statement-breakpoint
DROP POLICY IF EXISTS "Board versions write by owner or editor collaborator" ON "board_versions";
--> statement-breakpoint
CREATE POLICY "Board versions write by owner or editor collaborator"
	ON "board_versions" FOR ALL
	USING (public.can_access_board(user_id, board_id, 'edit'))
	WITH CHECK (public.can_access_board(user_id, board_id, 'edit'));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board comments read by owner, collaborator, or public comments" ON "board_comments";
--> statement-breakpoint
CREATE POLICY "Board comments read by owner, collaborator, or public comments"
	ON "board_comments" FOR SELECT
	USING (
		public.can_access_board(board_owner_id, board_id, 'view')
		OR EXISTS (
			SELECT 1 FROM boards b
			WHERE b.user_id = board_comments.board_owner_id
				AND b.board_id = board_comments.board_id
				AND b.public_share_id IS NOT NULL
				AND b.shared_at IS NOT NULL
				AND b.allow_public_comments = true
		)
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Board comments write by commenter or public comments author" ON "board_comments";
--> statement-breakpoint
CREATE POLICY "Board comments write by commenter or public comments author"
	ON "board_comments" FOR ALL
	USING (
		public.can_comment_board(board_owner_id, board_id)
		OR (
			author_user_id = public.rls_actor_user_id()
			AND EXISTS (
				SELECT 1 FROM boards b
				WHERE b.user_id = board_comments.board_owner_id
					AND b.board_id = board_comments.board_id
					AND b.public_share_id IS NOT NULL
					AND b.shared_at IS NOT NULL
					AND b.allow_public_comments = true
			)
		)
	)
	WITH CHECK (
		public.can_comment_board(board_owner_id, board_id)
		OR (
			author_user_id = public.rls_actor_user_id()
			AND EXISTS (
				SELECT 1 FROM boards b
				WHERE b.user_id = board_comments.board_owner_id
					AND b.board_id = board_comments.board_id
					AND b.public_share_id IS NOT NULL
					AND b.shared_at IS NOT NULL
					AND b.allow_public_comments = true
			)
		)
	);
--> statement-breakpoint

-- ── Policies on new collaboration & AI Harness tables ──
DROP POLICY IF EXISTS "Board Yjs docs read by owner or collaborator" ON "board_yjs_docs";
--> statement-breakpoint
CREATE POLICY "Board Yjs docs read by owner or collaborator"
	ON "board_yjs_docs" FOR SELECT
	USING (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, 'view')
		     ELSE public.can_access_workspace(board_owner_id, 'view')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_docs.board_owner_id
		              AND a.article_id = board_yjs_docs.doc_id
		              AND public.can_access_article(a.user_id, a.board_id, 'view')
		          )
		END
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Board Yjs docs write by owner or editor collaborator" ON "board_yjs_docs";
--> statement-breakpoint
CREATE POLICY "Board Yjs docs write by owner or editor collaborator"
	ON "board_yjs_docs" FOR ALL
	USING (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, 'edit')
		     ELSE public.can_access_workspace(board_owner_id, 'edit')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_docs.board_owner_id
		              AND a.article_id = board_yjs_docs.doc_id
		              AND public.can_access_article(a.user_id, a.board_id, 'edit')
		          )
		END
	)
	WITH CHECK (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, 'edit')
		     ELSE public.can_access_workspace(board_owner_id, 'edit')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_docs.board_owner_id
		              AND a.article_id = board_yjs_docs.doc_id
		              AND public.can_access_article(a.user_id, a.board_id, 'edit')
		          )
		END
	);
--> statement-breakpoint

DROP POLICY IF EXISTS "Board Yjs updates read by owner or collaborator" ON "board_yjs_updates";
--> statement-breakpoint
CREATE POLICY "Board Yjs updates read by owner or collaborator"
	ON "board_yjs_updates" FOR SELECT
	USING (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, 'view')
		     ELSE public.can_access_workspace(board_owner_id, 'view')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_updates.board_owner_id
		              AND a.article_id = board_yjs_updates.doc_id
		              AND public.can_access_article(a.user_id, a.board_id, 'view')
		          )
		END
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Board Yjs updates write by owner or editor collaborator" ON "board_yjs_updates";
--> statement-breakpoint
CREATE POLICY "Board Yjs updates write by owner or editor collaborator"
	ON "board_yjs_updates" FOR ALL
	USING (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, 'edit')
		     ELSE public.can_access_workspace(board_owner_id, 'edit')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_updates.board_owner_id
		              AND a.article_id = board_yjs_updates.doc_id
		              AND public.can_access_article(a.user_id, a.board_id, 'edit')
		          )
		END
	)
	WITH CHECK (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, 'edit')
		     ELSE public.can_access_workspace(board_owner_id, 'edit')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_updates.board_owner_id
		              AND a.article_id = board_yjs_updates.doc_id
		              AND public.can_access_article(a.user_id, a.board_id, 'edit')
		          )
		END
	);
--> statement-breakpoint

-- Board members: owners manage all rows; users read their own active rows;
-- verified-email invitees can read and activate their own pending unbound row
-- without modifying its assigned role.
DROP POLICY IF EXISTS "Board members read by owner or self" ON "board_members";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board members write by board owner" ON "board_members";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board members insert by board owner" ON "board_members";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board members update by board owner or verified invitee" ON "board_members";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board members delete by board owner" ON "board_members";
--> statement-breakpoint
CREATE POLICY "Board members read by owner or self"
	ON "board_members" FOR SELECT
	USING (
		public.can_access_workspace(board_owner_id, 'owner')
		OR member_user_id = public.rls_actor_user_id()
		OR (
			status = 'pending'
			AND member_user_id IS NULL
			AND current_setting('app.email_verified', true) = 'true'
			AND lower(invited_email) = lower(NULLIF(current_setting('app.user_email', true), ''))
		)
	);
--> statement-breakpoint
CREATE POLICY "Board members insert by board owner"
	ON "board_members" FOR INSERT
	WITH CHECK (public.can_access_board(board_owner_id, board_id, 'owner'));
--> statement-breakpoint
CREATE POLICY "Board members update by board owner or verified invitee"
	ON "board_members" FOR UPDATE
	USING (
		public.can_access_board(board_owner_id, board_id, 'owner')
		OR (
			status = 'pending'
			AND member_user_id IS NULL
			AND current_setting('app.email_verified', true) = 'true'
			AND lower(invited_email) = lower(NULLIF(current_setting('app.user_email', true), ''))
		)
	)
	WITH CHECK (
		public.can_access_board(board_owner_id, board_id, 'owner')
		OR (
			status = 'active'
			AND member_user_id = public.rls_actor_user_id()
			AND role = public.get_board_member_role(member_id)
			AND current_setting('app.email_verified', true) = 'true'
			AND lower(invited_email) = lower(NULLIF(current_setting('app.user_email', true), ''))
		)
	);
--> statement-breakpoint
CREATE POLICY "Board members delete by board owner"
	ON "board_members" FOR DELETE
	USING (public.can_access_board(board_owner_id, board_id, 'owner'));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board share links read by owner or matching token" ON "board_share_links";
--> statement-breakpoint
DROP POLICY IF EXISTS "Board share links write by board owner" ON "board_share_links";
--> statement-breakpoint
CREATE POLICY "Board share links read by owner or matching token"
	ON "board_share_links" FOR SELECT
	USING (
		public.can_access_board(board_owner_id, board_id, 'owner')
		OR share_token = NULLIF(current_setting('app.share_token', true), '')
	);
--> statement-breakpoint
CREATE POLICY "Board share links write by board owner"
	ON "board_share_links" FOR ALL
	USING (public.can_access_board(board_owner_id, board_id, 'owner'))
	WITH CHECK (public.can_access_board(board_owner_id, board_id, 'owner'));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board drafts read by owner or collaborator" ON "board_drafts";
--> statement-breakpoint
CREATE POLICY "Board drafts read by owner or collaborator"
	ON "board_drafts" FOR SELECT
	USING (public.can_access_board(board_owner_id, board_id, 'view'));
--> statement-breakpoint
DROP POLICY IF EXISTS "Board drafts write by owner or editor collaborator" ON "board_drafts";
--> statement-breakpoint
CREATE POLICY "Board drafts write by owner or editor collaborator"
	ON "board_drafts" FOR ALL
	USING (public.can_access_board(board_owner_id, board_id, 'edit'))
	WITH CHECK (public.can_access_board(board_owner_id, board_id, 'edit'));
