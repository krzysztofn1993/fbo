CREATE TYPE "public"."fixed_plan_direction" AS ENUM('income', 'expense');--> statement-breakpoint
CREATE TYPE "public"."fixed_plan_frequency" AS ENUM('once', 'weekly', 'monthly', 'yearly');--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'fixed_item_created';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'fixed_item_changed';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'fixed_item_ended';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'fixed_item_deleted';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'fixed_occurrence_set';--> statement-breakpoint
ALTER TYPE "public"."history_subject_kind" ADD VALUE 'fixed_plan_item';--> statement-breakpoint
CREATE TABLE "fixed_plan_item_terms" (
	"item_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"category_id" uuid NOT NULL,
	"label" text,
	"reporting_class" "reporting_class" DEFAULT 'standard' NOT NULL,
	"account_id" uuid,
	CONSTRAINT "fixed_plan_item_terms_item_id_effective_from_pk" PRIMARY KEY("item_id","effective_from"),
	CONSTRAINT "fixed_plan_item_terms_effective_from_check" CHECK (extract(day from "fixed_plan_item_terms"."effective_from") = 1),
	CONSTRAINT "fixed_plan_item_terms_amount_check" CHECK ("fixed_plan_item_terms"."amount_minor" > 0),
	CONSTRAINT "fixed_plan_item_terms_label_check" CHECK ("fixed_plan_item_terms"."label" IS NULL OR (char_length("fixed_plan_item_terms"."label") <= 200 AND btrim("fixed_plan_item_terms"."label") <> ''))
);
--> statement-breakpoint
CREATE TABLE "fixed_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"direction" "fixed_plan_direction" NOT NULL,
	"currency" text NOT NULL,
	"frequency" "fixed_plan_frequency" NOT NULL,
	"interval" integer DEFAULT 1 NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_plan_items_name_check" CHECK (char_length("fixed_plan_items"."name") <= 200 AND btrim("fixed_plan_items"."name") <> ''),
	CONSTRAINT "fixed_plan_items_currency_check" CHECK ("fixed_plan_items"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "fixed_plan_items_interval_check" CHECK ("fixed_plan_items"."interval" BETWEEN 1 AND 120 AND ("fixed_plan_items"."frequency" <> 'once' OR "fixed_plan_items"."interval" = 1)),
	CONSTRAINT "fixed_plan_items_end_date_check" CHECK ("fixed_plan_items"."end_date" IS NULL OR ("fixed_plan_items"."end_date" >= "fixed_plan_items"."start_date" AND "fixed_plan_items"."frequency" <> 'once')),
	CONSTRAINT "fixed_plan_items_note_check" CHECK ("fixed_plan_items"."note" IS NULL OR (char_length("fixed_plan_items"."note") <= 1000 AND btrim("fixed_plan_items"."note") <> ''))
);
--> statement-breakpoint
CREATE TABLE "fixed_plan_occurrences" (
	"item_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"amount_override_minor" bigint,
	"skipped" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_plan_occurrences_item_id_due_date_pk" PRIMARY KEY("item_id","due_date"),
	CONSTRAINT "fixed_plan_occurrences_amount_override_check" CHECK ("fixed_plan_occurrences"."amount_override_minor" IS NULL OR "fixed_plan_occurrences"."amount_override_minor" > 0),
	CONSTRAINT "fixed_plan_occurrences_skipped_or_amount_check" CHECK (NOT ("fixed_plan_occurrences"."skipped" AND "fixed_plan_occurrences"."amount_override_minor" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "legacy_fixed_plan_item_map" (
	"legacy_id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"migrated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legacy_fixed_plan_item_map_item_id_key" UNIQUE("item_id")
);
--> statement-breakpoint
ALTER TABLE "fixed_plan_item_terms" ADD CONSTRAINT "fixed_plan_item_terms_item_id_fixed_plan_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."fixed_plan_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_plan_item_terms" ADD CONSTRAINT "fixed_plan_item_terms_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_plan_item_terms" ADD CONSTRAINT "fixed_plan_item_terms_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_plan_occurrences" ADD CONSTRAINT "fixed_plan_occurrences_item_id_fixed_plan_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."fixed_plan_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legacy_fixed_plan_item_map" ADD CONSTRAINT "legacy_fixed_plan_item_map_item_id_fixed_plan_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."fixed_plan_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fixed_plan_item_terms_category_id_idx" ON "fixed_plan_item_terms" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "fixed_plan_item_terms_account_id_idx" ON "fixed_plan_item_terms" USING btree ("account_id");