CREATE TYPE "public"."history_entry_kind" AS ENUM('classification_assigned', 'classification_changed', 'classification_approved', 'legacy_data_migrated');--> statement-breakpoint
CREATE TYPE "public"."history_entry_source" AS ENUM('manual', 'migration');--> statement-breakpoint
CREATE TABLE "history_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" "history_entry_kind" NOT NULL,
	"source" "history_entry_source" NOT NULL,
	"transaction_id" uuid,
	"batch_id" uuid,
	"details" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "history_entries_recorded_at_id_idx" ON "history_entries" USING btree ("recorded_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "history_entries_transaction_id_idx" ON "history_entries" USING btree ("transaction_id");