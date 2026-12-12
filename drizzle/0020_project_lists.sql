CREATE INDEX IF NOT EXISTS "boards_project_list_idx"
  ON "boards" ("user_id", "workspace_id", "project_id", "updated_at" DESC, "board_id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "articles_project_list_idx"
  ON "articles" ("user_id", "workspace_id", "project_id", "updated_at" DESC, "article_id" DESC);
