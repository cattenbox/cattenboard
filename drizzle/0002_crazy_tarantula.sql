CREATE TABLE "articles" (
	"user_id" text NOT NULL,
	"article_id" text NOT NULL,
	"title" text NOT NULL,
	"excerpt" text DEFAULT '' NOT NULL,
	"content" jsonb NOT NULL,
	"html" text DEFAULT '' NOT NULL,
	"board_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "articles_user_id_article_id_pk" PRIMARY KEY("user_id","article_id")
);
