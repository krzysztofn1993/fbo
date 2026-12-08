CREATE TYPE "public"."budget_planning_method" AS ENUM('manual', 'historical_average', 'historical_median');--> statement-breakpoint
CREATE TABLE "budget_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"budget_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"label" text,
	"planned_amount_minor" bigint NOT NULL,
	"reporting_class" "reporting_class" DEFAULT 'standard' NOT NULL,
	"planning_method" "budget_planning_method" DEFAULT 'manual' NOT NULL,
	"lookback_months" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_items_planned_amount_check" CHECK ("budget_items"."planned_amount_minor" >= 0),
	CONSTRAINT "budget_items_label_check" CHECK ("budget_items"."label" IS NULL OR (char_length("budget_items"."label") <= 200 AND btrim("budget_items"."label") <> '')),
	CONSTRAINT "budget_items_lookback_months_check" CHECK (("budget_items"."planning_method" = 'manual') = ("budget_items"."lookback_months" IS NULL) AND ("budget_items"."lookback_months" IS NULL OR "budget_items"."lookback_months" BETWEEN 1 AND 24)),
	CONSTRAINT "budget_items_note_check" CHECK ("budget_items"."note" IS NULL OR (char_length("budget_items"."note") <= 1000 AND btrim("budget_items"."note") <> ''))
);
--> statement-breakpoint
CREATE TABLE "budgets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"month" date NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budgets_month_currency_key" UNIQUE("month","currency"),
	CONSTRAINT "budgets_month_check" CHECK (extract(day from "budgets"."month") = 1),
	CONSTRAINT "budgets_currency_check" CHECK ("budgets"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "legacy_budget_items" (
	"legacy_id" uuid PRIMARY KEY NOT NULL,
	"budget_item_id" uuid NOT NULL,
	"legacy_source_file_id" uuid,
	"source_file_name" text,
	"source_sheet" text,
	"source_cell" text,
	"planned_refund" boolean DEFAULT false NOT NULL,
	"migrated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "legacy_budget_map" (
	"legacy_id" uuid PRIMARY KEY NOT NULL,
	"budget_id" uuid NOT NULL,
	"migrated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budget_items" ADD CONSTRAINT "budget_items_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_items" ADD CONSTRAINT "budget_items_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legacy_budget_items" ADD CONSTRAINT "legacy_budget_items_budget_item_id_budget_items_id_fk" FOREIGN KEY ("budget_item_id") REFERENCES "public"."budget_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legacy_budget_map" ADD CONSTRAINT "legacy_budget_map_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_items_budget_id_idx" ON "budget_items" USING btree ("budget_id");--> statement-breakpoint
CREATE INDEX "budget_items_category_id_idx" ON "budget_items" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "legacy_budget_items_budget_item_id_idx" ON "legacy_budget_items" USING btree ("budget_item_id");