CREATE TABLE "assets" (
	"user_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"mime_type" text NOT NULL,
	"data_url" text NOT NULL,
	"prompt" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_user_id_asset_id_pk" PRIMARY KEY("user_id","asset_id")
);
