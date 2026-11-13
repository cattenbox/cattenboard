CREATE TABLE "billing_checkouts" (
	"checkout_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"plan" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Same defense-in-depth as 0009: no policy, so only the owner/superuser connection can read or write.
ALTER TABLE "billing_checkouts" ENABLE ROW LEVEL SECURITY;
