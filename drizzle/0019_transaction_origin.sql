CREATE TYPE "public"."transaction_origin" AS ENUM('legacy_migration', 'manual');--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'transaction_created';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'transaction_updated';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'transaction_deleted';--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "origin" "transaction_origin";