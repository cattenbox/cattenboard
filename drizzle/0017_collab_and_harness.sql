-- ── Extend existing tables (zero-downtime safe defaults) ──
ALTER TABLE "workspaces" ADD COLUMN "default_member_role" text DEFAULT 'editor' NOT NULL;
--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "allow_direct_write" boolean DEFAULT false NOT NULL;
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
CREATE UNIQUE INDEX "board_members_board_user_unique" ON "board_members" USING btree ("board_owner_id","board_id","member_user_id");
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

-- ── Multi-collaborator RLS helper functions (uses transaction-local SET LOCAL settings) ──
CREATE OR REPLACE FUNCTION public.can_access_board(
	target_owner_id text,
	target_board_id text,
	require_write boolean DEFAULT false
) RETURNS boolean
LANGUAGE sql STABLE AS $$
	SELECT
		target_owner_id = NULLIF(current_setting('app.user_id', true), '')
		OR EXISTS (
			SELECT 1 FROM board_members m
			WHERE m.board_owner_id = target_owner_id
				AND m.board_id = target_board_id
				AND m.member_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
				AND m.status = 'active'
				AND (NOT require_write OR m.role IN ('owner', 'editor'))
		)
		OR EXISTS (
			SELECT 1 FROM board_share_links l
			WHERE l.board_owner_id = target_owner_id
				AND l.board_id = target_board_id
				AND l.share_token = NULLIF(current_setting('app.share_token', true), '')
				AND l.revoked_at IS NULL
				AND (l.expires_at IS NULL OR l.expires_at > now())
				AND (NOT require_write OR l.role = 'editor')
		);
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.can_comment_board(
	target_owner_id text,
	target_board_id text
) RETURNS boolean
LANGUAGE sql STABLE AS $$
	SELECT
		target_owner_id = NULLIF(current_setting('app.user_id', true), '')
		OR EXISTS (
			SELECT 1 FROM board_members m
			WHERE m.board_owner_id = target_owner_id
				AND m.board_id = target_board_id
				AND m.member_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
				AND m.status = 'active'
				AND m.role IN ('owner', 'editor', 'commenter')
		)
		OR EXISTS (
			SELECT 1 FROM board_share_links l
			WHERE l.board_owner_id = target_owner_id
				AND l.board_id = target_board_id
				AND l.share_token = NULLIF(current_setting('app.share_token', true), '')
				AND l.revoked_at IS NULL
				AND (l.expires_at IS NULL OR l.expires_at > now())
				AND l.role IN ('editor', 'commenter')
		);
$$;
--> statement-breakpoint

-- ── Updated multi-collaborator policies on existing boards & articles ──
DROP POLICY IF EXISTS "Users can access own boards" ON "boards";
--> statement-breakpoint
DROP POLICY IF EXISTS "Boards read by owner, collaborator, or public share" ON "boards";
--> statement-breakpoint
CREATE POLICY "Boards read by owner, collaborator, or public share"
	ON "boards" FOR SELECT
	USING (
		public.can_access_board(user_id, board_id, false)
		OR (public_share_id IS NOT NULL AND shared_at IS NOT NULL)
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Boards write by owner or editor collaborator" ON "boards";
--> statement-breakpoint
CREATE POLICY "Boards write by owner or editor collaborator"
	ON "boards" FOR ALL
	USING (public.can_access_board(user_id, board_id, true))
	WITH CHECK (public.can_access_board(user_id, board_id, true));
--> statement-breakpoint

DROP POLICY IF EXISTS "Users can access own articles" ON "articles";
--> statement-breakpoint
DROP POLICY IF EXISTS "Articles read by owner or board collaborator" ON "articles";
--> statement-breakpoint
CREATE POLICY "Articles read by owner or board collaborator"
	ON "articles" FOR SELECT
	USING (
		user_id = NULLIF(current_setting('app.user_id', true), '')
		OR (board_id IS NOT NULL AND public.can_access_board(user_id, board_id, false))
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Articles write by owner or board editor" ON "articles";
--> statement-breakpoint
CREATE POLICY "Articles write by owner or board editor"
	ON "articles" FOR ALL
	USING (
		user_id = NULLIF(current_setting('app.user_id', true), '')
		OR (board_id IS NOT NULL AND public.can_access_board(user_id, board_id, true))
	)
	WITH CHECK (
		user_id = NULLIF(current_setting('app.user_id', true), '')
		OR (board_id IS NOT NULL AND public.can_access_board(user_id, board_id, true))
	);
--> statement-breakpoint

-- ── Backfill missing RLS policies on historical tables (0013–0016) ──
DROP POLICY IF EXISTS "Users can access own billing checkouts" ON "billing_checkouts";
--> statement-breakpoint
CREATE POLICY "Users can access own billing checkouts"
	ON "billing_checkouts" FOR ALL
	USING (user_id = NULLIF(current_setting('app.user_id', true), ''))
	WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), ''));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board files read by owner or collaborator" ON "board_files";
--> statement-breakpoint
CREATE POLICY "Board files read by owner or collaborator"
	ON "board_files" FOR SELECT
	USING (
		owner_id = NULLIF(current_setting('app.user_id', true), '')
		OR EXISTS (
			SELECT 1 FROM board_members m
			WHERE m.board_owner_id = board_files.owner_id
				AND m.member_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
				AND m.status = 'active'
		)
		OR EXISTS (
			SELECT 1 FROM board_share_links l
			WHERE l.board_owner_id = board_files.owner_id
				AND l.share_token = NULLIF(current_setting('app.share_token', true), '')
				AND l.revoked_at IS NULL
				AND (l.expires_at IS NULL OR l.expires_at > now())
		)
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Board files write by owner or editor collaborator" ON "board_files";
--> statement-breakpoint
CREATE POLICY "Board files write by owner or editor collaborator"
	ON "board_files" FOR ALL
	USING (
		owner_id = NULLIF(current_setting('app.user_id', true), '')
		OR EXISTS (
			SELECT 1 FROM board_members m
			WHERE m.board_owner_id = board_files.owner_id
				AND m.member_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
				AND m.status = 'active'
				AND m.role IN ('owner', 'editor')
		)
		OR EXISTS (
			SELECT 1 FROM board_share_links l
			WHERE l.board_owner_id = board_files.owner_id
				AND l.share_token = NULLIF(current_setting('app.share_token', true), '')
				AND l.revoked_at IS NULL
				AND (l.expires_at IS NULL OR l.expires_at > now())
				AND l.role = 'editor'
		)
	)
	WITH CHECK (
		owner_id = NULLIF(current_setting('app.user_id', true), '')
		OR EXISTS (
			SELECT 1 FROM board_members m
			WHERE m.board_owner_id = board_files.owner_id
				AND m.member_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
				AND m.status = 'active'
				AND m.role IN ('owner', 'editor')
		)
		OR EXISTS (
			SELECT 1 FROM board_share_links l
			WHERE l.board_owner_id = board_files.owner_id
				AND l.share_token = NULLIF(current_setting('app.share_token', true), '')
				AND l.revoked_at IS NULL
				AND (l.expires_at IS NULL OR l.expires_at > now())
				AND l.role = 'editor'
		)
	);
--> statement-breakpoint

DROP POLICY IF EXISTS "Users can access own api tokens" ON "api_tokens";
--> statement-breakpoint
CREATE POLICY "Users can access own api tokens"
	ON "api_tokens" FOR ALL
	USING (user_id = NULLIF(current_setting('app.user_id', true), ''))
	WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), ''));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board versions read by owner or collaborator" ON "board_versions";
--> statement-breakpoint
CREATE POLICY "Board versions read by owner or collaborator"
	ON "board_versions" FOR SELECT
	USING (public.can_access_board(user_id, board_id, false));
--> statement-breakpoint
DROP POLICY IF EXISTS "Board versions write by owner or editor collaborator" ON "board_versions";
--> statement-breakpoint
CREATE POLICY "Board versions write by owner or editor collaborator"
	ON "board_versions" FOR ALL
	USING (public.can_access_board(user_id, board_id, true))
	WITH CHECK (public.can_access_board(user_id, board_id, true));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board comments read by owner, collaborator, or public comments" ON "board_comments";
--> statement-breakpoint
CREATE POLICY "Board comments read by owner, collaborator, or public comments"
	ON "board_comments" FOR SELECT
	USING (
		public.can_access_board(board_owner_id, board_id, false)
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
			author_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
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
			author_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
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
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, false)
		     ELSE board_owner_id = NULLIF(current_setting('app.user_id', true), '')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_docs.board_owner_id
		              AND a.article_id = board_yjs_docs.doc_id
		              AND a.board_id IS NOT NULL
		              AND public.can_access_board(a.user_id, a.board_id, false)
		          )
		END
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Board Yjs docs write by owner or editor collaborator" ON "board_yjs_docs";
--> statement-breakpoint
CREATE POLICY "Board Yjs docs write by owner or editor collaborator"
	ON "board_yjs_docs" FOR ALL
	USING (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, true)
		     ELSE board_owner_id = NULLIF(current_setting('app.user_id', true), '')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_docs.board_owner_id
		              AND a.article_id = board_yjs_docs.doc_id
		              AND a.board_id IS NOT NULL
		              AND public.can_access_board(a.user_id, a.board_id, true)
		          )
		END
	)
	WITH CHECK (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, true)
		     ELSE board_owner_id = NULLIF(current_setting('app.user_id', true), '')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_docs.board_owner_id
		              AND a.article_id = board_yjs_docs.doc_id
		              AND a.board_id IS NOT NULL
		              AND public.can_access_board(a.user_id, a.board_id, true)
		          )
		END
	);
--> statement-breakpoint

DROP POLICY IF EXISTS "Board Yjs updates read by owner or collaborator" ON "board_yjs_updates";
--> statement-breakpoint
CREATE POLICY "Board Yjs updates read by owner or collaborator"
	ON "board_yjs_updates" FOR SELECT
	USING (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, false)
		     ELSE board_owner_id = NULLIF(current_setting('app.user_id', true), '')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_updates.board_owner_id
		              AND a.article_id = board_yjs_updates.doc_id
		              AND a.board_id IS NOT NULL
		              AND public.can_access_board(a.user_id, a.board_id, false)
		          )
		END
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Board Yjs updates write by owner or editor collaborator" ON "board_yjs_updates";
--> statement-breakpoint
CREATE POLICY "Board Yjs updates write by owner or editor collaborator"
	ON "board_yjs_updates" FOR ALL
	USING (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, true)
		     ELSE board_owner_id = NULLIF(current_setting('app.user_id', true), '')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_updates.board_owner_id
		              AND a.article_id = board_yjs_updates.doc_id
		              AND a.board_id IS NOT NULL
		              AND public.can_access_board(a.user_id, a.board_id, true)
		          )
		END
	)
	WITH CHECK (
		CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, true)
		     ELSE board_owner_id = NULLIF(current_setting('app.user_id', true), '')
		          OR EXISTS (
		            SELECT 1 FROM articles a
		            WHERE a.user_id = board_yjs_updates.board_owner_id
		              AND a.article_id = board_yjs_updates.doc_id
		              AND a.board_id IS NOT NULL
		              AND public.can_access_board(a.user_id, a.board_id, true)
		          )
		END
	);
--> statement-breakpoint

-- Note: board_members and board_share_links policies intentionally do NOT call
-- public.can_access_board() to prevent RLS circular recursion.
DROP POLICY IF EXISTS "Board members read by owner or self" ON "board_members";
--> statement-breakpoint
CREATE POLICY "Board members read by owner or self"
	ON "board_members" FOR SELECT
	USING (
		board_owner_id = NULLIF(current_setting('app.user_id', true), '')
		OR member_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Board members write by board owner" ON "board_members";
--> statement-breakpoint
CREATE POLICY "Board members write by board owner"
	ON "board_members" FOR ALL
	USING (board_owner_id = NULLIF(current_setting('app.user_id', true), ''))
	WITH CHECK (board_owner_id = NULLIF(current_setting('app.user_id', true), ''));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board share links read by owner or matching token" ON "board_share_links";
--> statement-breakpoint
CREATE POLICY "Board share links read by owner or matching token"
	ON "board_share_links" FOR SELECT
	USING (
		board_owner_id = NULLIF(current_setting('app.user_id', true), '')
		OR share_token = NULLIF(current_setting('app.share_token', true), '')
	);
--> statement-breakpoint
DROP POLICY IF EXISTS "Board share links write by board owner" ON "board_share_links";
--> statement-breakpoint
CREATE POLICY "Board share links write by board owner"
	ON "board_share_links" FOR ALL
	USING (board_owner_id = NULLIF(current_setting('app.user_id', true), ''))
	WITH CHECK (board_owner_id = NULLIF(current_setting('app.user_id', true), ''));
--> statement-breakpoint

DROP POLICY IF EXISTS "Board drafts read by owner or collaborator" ON "board_drafts";
--> statement-breakpoint
CREATE POLICY "Board drafts read by owner or collaborator"
	ON "board_drafts" FOR SELECT
	USING (public.can_access_board(board_owner_id, board_id, false));
--> statement-breakpoint
DROP POLICY IF EXISTS "Board drafts write by owner or editor collaborator" ON "board_drafts";
--> statement-breakpoint
CREATE POLICY "Board drafts write by owner or editor collaborator"
	ON "board_drafts" FOR ALL
	USING (public.can_access_board(board_owner_id, board_id, true))
	WITH CHECK (public.can_access_board(board_owner_id, board_id, true));
