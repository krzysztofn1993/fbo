CREATE TYPE "public"."bank_account_mapping" AS ENUM('unassigned', 'assigned', 'ignored');--> statement-breakpoint
CREATE TYPE "public"."bank_account_usage" AS ENUM('private', 'business', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."bank_connection_status" AS ENUM('active', 'reconnect_required', 'revocation_failed', 'deleted');--> statement-breakpoint
CREATE TYPE "public"."bank_held_reason" AS ENUM('changed', 'uncertain', 'manual_match');--> statement-breakpoint
CREATE TYPE "public"."bank_held_status" AS ENUM('open', 'accepted', 'rejected', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."bank_sync_outcome" AS ENUM('running', 'succeeded', 'rate_limited', 'reconnect_required', 'failed');--> statement-breakpoint
CREATE TYPE "public"."bank_sync_trigger" AS ENUM('manual', 'scheduled');--> statement-breakpoint
ALTER TYPE "public"."history_entry_source" ADD VALUE 'bank';--> statement-breakpoint
ALTER TYPE "public"."transaction_origin" ADD VALUE 'bank';--> statement-breakpoint
CREATE TABLE "bank_account_balances" (
	"connection_account_id" uuid PRIMARY KEY NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"balance_type" text NOT NULL,
	"reference_date" date,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_authorizations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"state_hash" text NOT NULL,
	"aspsp_name" text NOT NULL,
	"aspsp_country" text NOT NULL,
	"connection_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_authorizations_state_hash_key" UNIQUE("state_hash")
);
--> statement-breakpoint
CREATE TABLE "bank_connection_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"connection_id" uuid NOT NULL,
	"identification_hash" text NOT NULL,
	"provider_account_uid" text,
	"name" text,
	"masked_number" text,
	"currency" text NOT NULL,
	"usage" "bank_account_usage" NOT NULL,
	"mapping" "bank_account_mapping" DEFAULT 'unassigned' NOT NULL,
	"account_id" uuid,
	"fetch_from" date,
	"fetched_through" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_connection_accounts_connection_id_identification_hash_key" UNIQUE("connection_id","identification_hash"),
	CONSTRAINT "bank_connection_accounts_currency_check" CHECK ("bank_connection_accounts"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "bank_connection_accounts_assigned_check" CHECK (("bank_connection_accounts"."mapping" = 'assigned') = ("bank_connection_accounts"."account_id" IS NOT NULL)),
	CONSTRAINT "bank_connection_accounts_business_check" CHECK ("bank_connection_accounts"."usage" <> 'business' OR "bank_connection_accounts"."mapping" <> 'assigned')
);
--> statement-breakpoint
CREATE TABLE "bank_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"aspsp_name" text NOT NULL,
	"aspsp_country" text NOT NULL,
	"psu_type" text NOT NULL,
	"required_psu_headers" text[] DEFAULT '{}'::text[] NOT NULL,
	"session_id" text,
	"status" "bank_connection_status" NOT NULL,
	"consent_valid_until" timestamp with time zone NOT NULL,
	"authorized_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"sync_run_id" uuid,
	"sync_started_at" timestamp with time zone,
	"last_attempted_sync_at" timestamp with time zone,
	"last_successful_sync_at" timestamp with time zone,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_connections_aspsp_country_check" CHECK ("bank_connections"."aspsp_country" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "bank_held_records" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"connection_account_id" uuid NOT NULL,
	"entry_hash" text NOT NULL,
	"version_hash" text NOT NULL,
	"reason" "bank_held_reason" NOT NULL,
	"status" "bank_held_status" DEFAULT 'open' NOT NULL,
	"existing_transaction_id" uuid,
	"booking_date" date NOT NULL,
	"operation_date" date,
	"amount_minor" bigint NOT NULL,
	"description" text NOT NULL,
	"counterparty_name" text,
	"metadata" jsonb NOT NULL,
	"first_seen_run_id" uuid NOT NULL,
	"last_seen_run_id" uuid NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_held_records_account_id_entry_hash_version_hash_key" UNIQUE("account_id","entry_hash","version_hash")
);
--> statement-breakpoint
CREATE TABLE "bank_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"connection_id" uuid NOT NULL,
	"trigger" "bank_sync_trigger" NOT NULL,
	"outcome" "bank_sync_outcome" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"fetched" integer DEFAULT 0 NOT NULL,
	"inserted" integer DEFAULT 0 NOT NULL,
	"already_present" integer DEFAULT 0 NOT NULL,
	"already_decided" integer DEFAULT 0 NOT NULL,
	"held" integer DEFAULT 0 NOT NULL,
	"counterparties_filled" integer DEFAULT 0 NOT NULL,
	"skipped_pending" integer DEFAULT 0 NOT NULL,
	"skipped_no_reference" integer DEFAULT 0 NOT NULL,
	"skipped_no_date" integer DEFAULT 0 NOT NULL,
	"skipped_zero_amount" integer DEFAULT 0 NOT NULL,
	"skipped_currency" integer DEFAULT 0 NOT NULL,
	"skipped_before_start" integer DEFAULT 0 NOT NULL,
	"psu_headers_sent" boolean DEFAULT false NOT NULL,
	"error_code" text
);
--> statement-breakpoint
CREATE TABLE "transaction_bank_sources" (
	"transaction_id" uuid PRIMARY KEY NOT NULL,
	"dedupe_account_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"connection_account_id" uuid NOT NULL,
	"first_sync_run_id" uuid NOT NULL,
	"entry_hash" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transaction_bank_sources_dedupe_account_id_entry_hash_key" UNIQUE("dedupe_account_id","entry_hash")
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "counterparty_name" text;--> statement-breakpoint
ALTER TABLE "bank_account_balances" ADD CONSTRAINT "bank_account_balances_connection_account_id_bank_connection_accounts_id_fk" FOREIGN KEY ("connection_account_id") REFERENCES "public"."bank_connection_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_authorizations" ADD CONSTRAINT "bank_authorizations_connection_id_bank_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."bank_connections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_connection_accounts" ADD CONSTRAINT "bank_connection_accounts_connection_id_bank_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."bank_connections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_connection_accounts" ADD CONSTRAINT "bank_connection_accounts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_held_records" ADD CONSTRAINT "bank_held_records_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_held_records" ADD CONSTRAINT "bank_held_records_connection_account_id_bank_connection_accounts_id_fk" FOREIGN KEY ("connection_account_id") REFERENCES "public"."bank_connection_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_held_records" ADD CONSTRAINT "bank_held_records_existing_transaction_id_transactions_id_fk" FOREIGN KEY ("existing_transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_held_records" ADD CONSTRAINT "bank_held_records_first_seen_run_id_bank_sync_runs_id_fk" FOREIGN KEY ("first_seen_run_id") REFERENCES "public"."bank_sync_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_held_records" ADD CONSTRAINT "bank_held_records_last_seen_run_id_bank_sync_runs_id_fk" FOREIGN KEY ("last_seen_run_id") REFERENCES "public"."bank_sync_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_sync_runs" ADD CONSTRAINT "bank_sync_runs_connection_id_bank_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."bank_connections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_bank_sources" ADD CONSTRAINT "transaction_bank_sources_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_bank_sources" ADD CONSTRAINT "transaction_bank_sources_dedupe_account_id_accounts_id_fk" FOREIGN KEY ("dedupe_account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_bank_sources" ADD CONSTRAINT "transaction_bank_sources_connection_id_bank_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."bank_connections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_bank_sources" ADD CONSTRAINT "transaction_bank_sources_connection_account_id_bank_connection_accounts_id_fk" FOREIGN KEY ("connection_account_id") REFERENCES "public"."bank_connection_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_bank_sources" ADD CONSTRAINT "transaction_bank_sources_first_sync_run_id_bank_sync_runs_id_fk" FOREIGN KEY ("first_sync_run_id") REFERENCES "public"."bank_sync_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_authorizations_connection_id_idx" ON "bank_authorizations" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "bank_connection_accounts_account_id_idx" ON "bank_connection_accounts" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_connections_bank_key" ON "bank_connections" USING btree ("provider","aspsp_name","aspsp_country") WHERE "bank_connections"."status" <> 'deleted';--> statement-breakpoint
CREATE UNIQUE INDEX "bank_held_records_open_key" ON "bank_held_records" USING btree ("account_id","entry_hash") WHERE "bank_held_records"."status" = 'open';--> statement-breakpoint
CREATE INDEX "bank_held_records_connection_account_id_idx" ON "bank_held_records" USING btree ("connection_account_id");--> statement-breakpoint
CREATE INDEX "bank_held_records_existing_transaction_id_idx" ON "bank_held_records" USING btree ("existing_transaction_id");--> statement-breakpoint
CREATE INDEX "bank_held_records_first_seen_run_id_idx" ON "bank_held_records" USING btree ("first_seen_run_id");--> statement-breakpoint
CREATE INDEX "bank_held_records_last_seen_run_id_idx" ON "bank_held_records" USING btree ("last_seen_run_id");--> statement-breakpoint
CREATE INDEX "bank_sync_runs_connection_id_started_at_idx" ON "bank_sync_runs" USING btree ("connection_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transaction_bank_sources_connection_id_idx" ON "transaction_bank_sources" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "transaction_bank_sources_connection_account_id_idx" ON "transaction_bank_sources" USING btree ("connection_account_id");--> statement-breakpoint
CREATE INDEX "transaction_bank_sources_first_sync_run_id_idx" ON "transaction_bank_sources" USING btree ("first_sync_run_id");--> statement-breakpoint
CREATE INDEX "legacy_transaction_sources_bank_record_id_hash_idx" ON "legacy_transaction_sources" USING btree ("bank_record_id_hash");