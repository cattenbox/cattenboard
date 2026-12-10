CREATE TABLE IF NOT EXISTS "attribution_visits" (
  "visit_id" text PRIMARY KEY NOT NULL,
  "visitor_id" text NOT NULL,
  "ref" text DEFAULT 'direct' NOT NULL,
  "utm_source" text,
  "utm_medium" text,
  "utm_campaign" text,
  "landing_path" text DEFAULT '/' NOT NULL,
  "referrer_host" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "attribution_visits_ref_created_idx"
  ON "attribution_visits" ("ref", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "attribution_visits_visitor_ref_idx"
  ON "attribution_visits" ("visitor_id", "ref");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_attributions" (
  "user_id" text PRIMARY KEY NOT NULL,
  "visitor_id" text,
  "ref" text DEFAULT 'direct' NOT NULL,
  "last_ref" text,
  "utm_source" text,
  "utm_medium" text,
  "utm_campaign" text,
  "landing_path" text DEFAULT '/' NOT NULL,
  "referrer_host" text,
  "first_touch_at" timestamp with time zone,
  "signed_up_at" timestamp with time zone DEFAULT now() NOT NULL,
  "first_board_at" timestamp with time zone,
  "first_ai_at" timestamp with time zone,
  "first_collab_at" timestamp with time zone,
  "first_api_token_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_attributions_ref_signed_up_idx"
  ON "user_attributions" ("ref", "signed_up_at");
--> statement-breakpoint
ALTER TABLE "attribution_visits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "Attribution visits system access" ON "attribution_visits";
--> statement-breakpoint
CREATE POLICY "Attribution visits system access"
  ON "attribution_visits" FOR ALL
  USING (current_setting('app.system_bypass', true) = 'true')
  WITH CHECK (current_setting('app.system_bypass', true) = 'true');
--> statement-breakpoint
ALTER TABLE "user_attributions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "User attributions read own or system" ON "user_attributions";
--> statement-breakpoint
CREATE POLICY "User attributions read own or system"
  ON "user_attributions" FOR SELECT
  USING (
    current_setting('app.system_bypass', true) = 'true'
    OR user_id = current_setting('app.actor_user_id', true)
    OR user_id = current_setting('app.user_id', true)
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "User attributions insert own or system" ON "user_attributions";
--> statement-breakpoint
CREATE POLICY "User attributions insert own or system"
  ON "user_attributions" FOR INSERT
  WITH CHECK (
    current_setting('app.system_bypass', true) = 'true'
    OR user_id = current_setting('app.actor_user_id', true)
    OR user_id = current_setting('app.user_id', true)
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "User attributions update own or system" ON "user_attributions";
--> statement-breakpoint
CREATE POLICY "User attributions update own or system"
  ON "user_attributions" FOR UPDATE
  USING (
    current_setting('app.system_bypass', true) = 'true'
    OR user_id = current_setting('app.actor_user_id', true)
    OR user_id = current_setting('app.user_id', true)
  )
  WITH CHECK (
    current_setting('app.system_bypass', true) = 'true'
    OR user_id = current_setting('app.actor_user_id', true)
    OR user_id = current_setting('app.user_id', true)
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "User attributions delete system only" ON "user_attributions";
--> statement-breakpoint
CREATE POLICY "User attributions delete system only"
  ON "user_attributions" FOR DELETE
  USING (current_setting('app.system_bypass', true) = 'true');
