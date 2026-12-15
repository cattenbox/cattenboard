CREATE TABLE "resources" (
  "owner_id" text NOT NULL,
  "id" text NOT NULL,
  "body" jsonb NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("owner_id", "id")
);
--> statement-breakpoint
ALTER TABLE "resources" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "Resources read within workspace" ON "resources" FOR SELECT
  USING (public.can_access_workspace(owner_id, 'view'));
--> statement-breakpoint
CREATE POLICY "Resources create by workspace editor" ON "resources" FOR INSERT
  WITH CHECK (public.can_access_workspace(owner_id, 'edit'));
--> statement-breakpoint
CREATE POLICY "Resources update by workspace editor" ON "resources" FOR UPDATE
  USING (public.can_access_workspace(owner_id, 'edit'))
  WITH CHECK (public.can_access_workspace(owner_id, 'edit'));
