CREATE TABLE "board_files" (
	"owner_id" text NOT NULL,
	"file_id" text NOT NULL,
	"mime_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text,
	"data" "bytea",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_files_owner_id_file_id_pk" PRIMARY KEY("owner_id","file_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "board_files_owner_sha256_unique" ON "board_files" USING btree ("owner_id","sha256");--> statement-breakpoint
-- Same defense-in-depth as 0009: no policy, so only the owner/superuser connection can read or write.
ALTER TABLE "board_files" ENABLE ROW LEVEL SECURITY;
