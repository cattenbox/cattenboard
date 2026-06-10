ALTER TABLE "user_billing" ALTER COLUMN "is_premium" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "user_billing" ALTER COLUMN "ai_count" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "user_billing" ALTER COLUMN "ai_limit" SET DEFAULT 10;--> statement-breakpoint
ALTER TABLE "user_billing" ALTER COLUMN "extra_credits" SET DEFAULT 0;--> statement-breakpoint
CREATE INDEX "agents_project_idx" ON "agents" USING btree ("user_id","project_id");--> statement-breakpoint
CREATE INDEX "articles_project_idx" ON "articles" USING btree ("user_id","project_id");--> statement-breakpoint
CREATE INDEX "articles_published_idx" ON "articles" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "assets_user_idx" ON "assets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "boards_project_idx" ON "boards" USING btree ("user_id","project_id");--> statement-breakpoint
CREATE INDEX "projects_workspace_idx" ON "projects" USING btree ("user_id","workspace_id");