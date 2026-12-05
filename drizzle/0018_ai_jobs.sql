CREATE TABLE IF NOT EXISTS "ai_jobs" (
  "job_id" text PRIMARY KEY NOT NULL,
  "idempotency_key" text NOT NULL,
  "owner_id" text NOT NULL,
  "user_id" text NOT NULL,
  "board_owner_id" text,
  "board_id" text,
  "workspace_id" text DEFAULT 'default' NOT NULL,
  "project_id" text DEFAULT 'default' NOT NULL,
  "task_type" text NOT NULL,
  "execution_mode" text DEFAULT 'trigger' NOT NULL,
  "trigger_run_id" text,
  "queue_name" text DEFAULT 'ai-free' NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "current_step" integer DEFAULT 0 NOT NULL,
  "total_steps" integer DEFAULT 3 NOT NULL,
  "step_label" text DEFAULT '' NOT NULL,
  "credit_cost" integer DEFAULT 1 NOT NULL,
  "charged" boolean DEFAULT false NOT NULL,
  "refunded_at" timestamp with time zone,
  "draft_id" text,
  "waitpoint_token_id" text,
  "revision_count" integer DEFAULT 0 NOT NULL,
  "max_revisions" integer DEFAULT 2 NOT NULL,
  "last_commit_key" text,
  "input_summary" text DEFAULT '' NOT NULL,
  "step_artifacts" jsonb,
  "result_ref" jsonb,
  "error_code" text,
  "error_message" text,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ai_jobs_status_check" CHECK (
    "status" IN ('queued', 'running', 'waiting_review', 'completed', 'failed', 'refunded', 'canceled')
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_jobs_owner_idempotency_unique"
  ON "ai_jobs" ("owner_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_jobs_board_active_idx"
  ON "ai_jobs" ("board_owner_id", "board_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_jobs_owner_active_idx"
  ON "ai_jobs" ("owner_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_jobs_draft_idx"
  ON "ai_jobs" ("draft_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_jobs_trigger_run_unique"
  ON "ai_jobs" ("trigger_run_id") WHERE "trigger_run_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "board_drafts" ADD COLUMN IF NOT EXISTS "source_job_id" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_drafts_source_job_idx"
  ON "board_drafts" ("source_job_id") WHERE "source_job_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs read by owner or board viewer" ON "ai_jobs";
--> statement-breakpoint
CREATE POLICY "AI jobs read by owner or board viewer"
  ON "ai_jobs" FOR SELECT
  USING (
    public.can_access_workspace(owner_id, 'view')
    OR (
      board_owner_id IS NOT NULL
      AND board_id IS NOT NULL
      AND public.can_access_board(board_owner_id, board_id, 'view')
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs write by owner or board editor" ON "ai_jobs";
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs insert by owner and authorized board editor" ON "ai_jobs";
--> statement-breakpoint
CREATE POLICY "AI jobs insert by owner and authorized board editor"
  ON "ai_jobs" FOR INSERT
  WITH CHECK (
    current_setting('app.system_bypass', true) = 'true'
    OR (
      public.can_access_workspace(owner_id, 'view')
      AND (
        (
          board_id IS NULL
          AND board_owner_id IS NULL
          AND public.can_access_workspace(owner_id, 'edit')
        )
        OR (
          board_id IS NOT NULL
          AND board_owner_id IS NOT NULL
          AND public.can_access_board(board_owner_id, board_id, 'edit')
        )
      )
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs update by workspace editor or system" ON "ai_jobs";
--> statement-breakpoint
CREATE POLICY "AI jobs update by workspace editor or system"
  ON "ai_jobs" FOR UPDATE
  USING (
    current_setting('app.system_bypass', true) = 'true'
    OR public.can_access_workspace(owner_id, 'edit')
  )
  WITH CHECK (
    current_setting('app.system_bypass', true) = 'true'
    OR public.can_access_workspace(owner_id, 'edit')
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs delete by workspace owner or system" ON "ai_jobs";
--> statement-breakpoint
CREATE POLICY "AI jobs delete by workspace owner or system"
  ON "ai_jobs" FOR DELETE
  USING (
    current_setting('app.system_bypass', true) = 'true'
    OR public.can_access_workspace(owner_id, 'owner')
  );
