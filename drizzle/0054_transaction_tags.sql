CREATE TYPE "public"."tag_color" AS ENUM('tag_1', 'tag_2', 'tag_3', 'tag_4', 'tag_5', 'tag_6', 'tag_7', 'tag_8', 'tag_9', 'tag_10', 'tag_11', 'tag_12', 'tag_13', 'tag_14', 'tag_15', 'tag_16');--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'tag_created';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'tag_renamed';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'tag_recolored';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'tag_deleted';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'transaction_tags_changed';--> statement-breakpoint
ALTER TYPE "public"."history_subject_kind" ADD VALUE 'tag';--> statement-breakpoint
CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"color" "tag_color" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tags_name_key_key" UNIQUE("name_key"),
	CONSTRAINT "tags_name_check" CHECK (char_length("tags"."name") BETWEEN 1 AND 60 AND btrim("tags"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "transaction_tags" (
	"transaction_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transaction_tags_transaction_id_tag_id_pk" PRIMARY KEY("transaction_id","tag_id")
);
--> statement-breakpoint
ALTER TABLE "transaction_tags" ADD CONSTRAINT "transaction_tags_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_tags" ADD CONSTRAINT "transaction_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transaction_tags_tag_id_transaction_id_idx" ON "transaction_tags" USING btree ("tag_id","transaction_id");