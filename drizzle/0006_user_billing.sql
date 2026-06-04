CREATE TABLE "user_billing" (
	"user_id" text PRIMARY KEY NOT NULL,
	"is_premium" boolean DEFAULT false NOT NULL,
	"ai_count" integer DEFAULT 0 NOT NULL,
	"ai_limit" integer DEFAULT 10 NOT NULL,
	"extra_credits" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
