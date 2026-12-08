CREATE TYPE "public"."opening_balance_source" AS ENUM('migrated', 'manual');--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'opening_balance_set';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'opening_balance_computed_accepted';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'opening_balance_difference_kept';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'opening_balance_deleted';--> statement-breakpoint
CREATE TABLE "legacy_opening_balance_sources" (
	"legacy_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"month_start" date NOT NULL,
	"legacy_account_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"legacy_source_file_id" uuid,
	"source_sheet" text,
	"source_cell" text
);
--> statement-breakpoint
CREATE TABLE "opening_balances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"month_start" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"source" "opening_balance_source" NOT NULL,
	"kept_computed_minor" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opening_balances_account_id_month_start_key" UNIQUE("account_id","month_start"),
	CONSTRAINT "opening_balances_month_start_check" CHECK (extract(day from "opening_balances"."month_start") = 1)
);
--> statement-breakpoint
ALTER TABLE "legacy_opening_balance_sources" ADD CONSTRAINT "legacy_opening_balance_sources_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "legacy_opening_balance_sources_account_id_month_start_idx" ON "legacy_opening_balance_sources" USING btree ("account_id","month_start");