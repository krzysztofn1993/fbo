ALTER TYPE "public"."history_entry_kind" ADD VALUE 'bank_sync_completed';--> statement-breakpoint
ALTER TABLE "bank_sync_runs" ADD COLUMN "superseded" integer DEFAULT 0 NOT NULL;