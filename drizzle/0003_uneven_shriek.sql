CREATE TABLE "projects" (
	"user_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_user_id_project_id_pk" PRIMARY KEY("user_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"user_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_user_id_workspace_id_pk" PRIMARY KEY("user_id","workspace_id")
);
--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "workspace_id" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "project_id" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "workspace_id" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "project_id" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
INSERT INTO "workspaces" ("user_id", "workspace_id", "name")
SELECT DISTINCT "user_id", 'default', 'Workspace'
FROM (
	SELECT "user_id" FROM "boards"
	UNION
	SELECT "user_id" FROM "articles"
	UNION
	SELECT "user_id" FROM "assets"
) users
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "projects" ("user_id", "workspace_id", "project_id", "name")
SELECT DISTINCT "user_id", 'default', 'default', 'General'
FROM (
	SELECT "user_id" FROM "boards"
	UNION
	SELECT "user_id" FROM "articles"
	UNION
	SELECT "user_id" FROM "assets"
) users
ON CONFLICT DO NOTHING;
