ALTER TYPE "public"."bank_held_reason" ADD VALUE 'unreadable';--> statement-breakpoint
ALTER TABLE "bank_held_records" ALTER COLUMN "amount_minor" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_held_records" ADD COLUMN "amount_text" text;--> statement-breakpoint
ALTER TABLE "bank_sync_runs" ADD COLUMN "unreadable" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_held_records" ADD CONSTRAINT "bank_held_records_amount_check" CHECK ("bank_held_records"."amount_minor" IS NOT NULL OR "bank_held_records"."amount_text" IS NOT NULL);