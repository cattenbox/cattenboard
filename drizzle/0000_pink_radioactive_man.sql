CREATE TABLE "boards" (
	"user_id" text NOT NULL,
	"board_id" text DEFAULT 'default' NOT NULL,
	"name" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "boards_user_id_board_id_pk" PRIMARY KEY("user_id","board_id")
);
