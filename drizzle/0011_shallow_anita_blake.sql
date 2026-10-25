ALTER TABLE "boards" ADD COLUMN "public_share_id" text;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "shared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "share_includes_articles" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "boards_public_share_id_unique" ON "boards" USING btree ("public_share_id");