ALTER TYPE "public"."history_entry_kind" ADD VALUE 'fixed_occurrence_matched';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'fixed_occurrence_unmatched';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'fixed_candidate_dismissed';--> statement-breakpoint
CREATE TABLE "fixed_plan_dismissed_candidates" (
	"item_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"transaction_id" uuid NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_plan_dismissed_candidates_item_id_due_date_transaction_id_pk" PRIMARY KEY("item_id","due_date","transaction_id")
);
--> statement-breakpoint
CREATE TABLE "fixed_plan_matches" (
	"item_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"transaction_id" uuid NOT NULL,
	"resolved_amount_minor" bigint NOT NULL,
	"resolved_category_id" uuid NOT NULL,
	"resolved_label" text,
	"resolved_reporting_class" "reporting_class" NOT NULL,
	"matched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_plan_matches_item_id_due_date_pk" PRIMARY KEY("item_id","due_date"),
	CONSTRAINT "fixed_plan_matches_transaction_id_key" UNIQUE("transaction_id"),
	CONSTRAINT "fixed_plan_matches_amount_check" CHECK ("fixed_plan_matches"."resolved_amount_minor" > 0),
	CONSTRAINT "fixed_plan_matches_label_check" CHECK ("fixed_plan_matches"."resolved_label" IS NULL OR (char_length("fixed_plan_matches"."resolved_label") <= 200 AND btrim("fixed_plan_matches"."resolved_label") <> ''))
);
--> statement-breakpoint
ALTER TABLE "fixed_plan_dismissed_candidates" ADD CONSTRAINT "fixed_plan_dismissed_candidates_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_plan_dismissed_candidates" ADD CONSTRAINT "fixed_plan_dismissed_candidates_occurrence_fk" FOREIGN KEY ("item_id","due_date") REFERENCES "public"."fixed_plan_occurrences"("item_id","due_date") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_plan_matches" ADD CONSTRAINT "fixed_plan_matches_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_plan_matches" ADD CONSTRAINT "fixed_plan_matches_resolved_category_id_categories_id_fk" FOREIGN KEY ("resolved_category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_plan_matches" ADD CONSTRAINT "fixed_plan_matches_occurrence_fk" FOREIGN KEY ("item_id","due_date") REFERENCES "public"."fixed_plan_occurrences"("item_id","due_date") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fixed_plan_dismissed_candidates_transaction_id_idx" ON "fixed_plan_dismissed_candidates" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "fixed_plan_matches_resolved_category_id_idx" ON "fixed_plan_matches" USING btree ("resolved_category_id");