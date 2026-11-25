ALTER TABLE "boards" ADD COLUMN "allow_public_comments" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE "board_versions" (
	"version_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"board_id" text NOT NULL,
	"revision" integer NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "board_versions_board_idx" ON "board_versions" USING btree ("user_id","board_id","revision");--> statement-breakpoint
ALTER TABLE "board_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "board_comments" (
	"comment_id" text PRIMARY KEY NOT NULL,
	"board_owner_id" text NOT NULL,
	"board_id" text NOT NULL,
	"parent_comment_id" text,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"target_shape_id" text,
	"author_user_id" text NOT NULL,
	"author_name" text NOT NULL,
	"body" text NOT NULL,
	"reaction" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "board_comments_board_idx" ON "board_comments" USING btree ("board_owner_id","board_id","created_at");--> statement-breakpoint
ALTER TABLE "board_comments" ENABLE ROW LEVEL SECURITY;
