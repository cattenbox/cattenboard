ALTER TABLE "articles" ADD COLUMN "public_share_id" text;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "articles_public_share_id_unique" ON "articles" USING btree ("public_share_id");