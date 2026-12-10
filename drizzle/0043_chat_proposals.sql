CREATE TYPE "public"."chat_proposal_status" AS ENUM('pending', 'applied', 'rejected', 'superseded', 'deleted');--> statement-breakpoint
ALTER TYPE "public"."history_entry_source" ADD VALUE 'chat';--> statement-breakpoint
CREATE TABLE "chat_proposal_items" (
	"proposal_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"transaction_version" text NOT NULL,
	"reporting_class" "reporting_class" NOT NULL,
	"was_approved" boolean NOT NULL,
	CONSTRAINT "chat_proposal_items_proposal_id_transaction_id_pk" PRIMARY KEY("proposal_id","transaction_id")
);
--> statement-breakpoint
CREATE TABLE "chat_proposals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"status" "chat_proposal_status" DEFAULT 'pending' NOT NULL,
	"category_id" uuid NOT NULL,
	"label" text,
	"model_name" text NOT NULL,
	"item_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"applied_batch_id" uuid,
	"superseded_by_id" uuid,
	CONSTRAINT "chat_proposals_decided_at_check" CHECK (("chat_proposals"."decided_at" IS NULL) = ("chat_proposals"."status" = 'pending')),
	CONSTRAINT "chat_proposals_applied_batch_id_check" CHECK ("chat_proposals"."applied_batch_id" IS NULL OR "chat_proposals"."status" = 'applied'),
	CONSTRAINT "chat_proposals_item_count_check" CHECK ("chat_proposals"."item_count" > 0),
	CONSTRAINT "chat_proposals_label_check" CHECK ("chat_proposals"."label" IS NULL OR (char_length("chat_proposals"."label") <= 200 AND btrim("chat_proposals"."label") <> ''))
);
--> statement-breakpoint
ALTER TABLE "chat_proposal_items" ADD CONSTRAINT "chat_proposal_items_proposal_id_chat_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."chat_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_proposal_items" ADD CONSTRAINT "chat_proposal_items_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_proposals" ADD CONSTRAINT "chat_proposals_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_proposals" ADD CONSTRAINT "chat_proposals_superseded_by_id_chat_proposals_id_fk" FOREIGN KEY ("superseded_by_id") REFERENCES "public"."chat_proposals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_proposal_items_transaction_id_idx" ON "chat_proposal_items" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "chat_proposals_status_created_at_idx" ON "chat_proposals" USING btree ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "chat_proposals_category_id_idx" ON "chat_proposals" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "chat_proposals_superseded_by_id_idx" ON "chat_proposals" USING btree ("superseded_by_id");