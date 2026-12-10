CREATE TYPE "public"."category_suggestion_source" AS ENUM('counterparty_rule', 'description_rule', 'exact_history', 'similar_history', 'model');--> statement-breakpoint
CREATE TYPE "public"."category_suggestion_status" AS ENUM('pending', 'conflict', 'approved', 'rejected', 'overridden', 'superseded', 'withdrawn');--> statement-breakpoint
CREATE TABLE "category_suggestion_rules" (
	"suggestion_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	CONSTRAINT "category_suggestion_rules_suggestion_id_rule_id_pk" PRIMARY KEY("suggestion_id","rule_id")
);
--> statement-breakpoint
CREATE TABLE "category_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"transaction_version" text NOT NULL,
	"source" "category_suggestion_source" NOT NULL,
	"status" "category_suggestion_status" NOT NULL,
	"category_id" uuid,
	"label" text,
	"reporting_class" "reporting_class",
	"confidence_bps" integer,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "category_suggestions_decided_at_check" CHECK (("category_suggestions"."decided_at" IS NULL) = ("category_suggestions"."status" IN ('pending', 'conflict'))),
	CONSTRAINT "category_suggestions_target_check" CHECK (("category_suggestions"."category_id" IS NULL) = ("category_suggestions"."reporting_class" IS NULL)
        AND ("category_suggestions"."category_id" IS NOT NULL
          OR ("category_suggestions"."label" IS NULL AND "category_suggestions"."source" IN ('counterparty_rule', 'description_rule')))
        AND ("category_suggestions"."status" <> 'conflict' OR "category_suggestions"."category_id" IS NULL)
        AND ("category_suggestions"."status" NOT IN ('pending', 'approved', 'rejected') OR "category_suggestions"."category_id" IS NOT NULL)),
	CONSTRAINT "category_suggestions_label_check" CHECK ("category_suggestions"."label" IS NULL OR (char_length("category_suggestions"."label") <= 200 AND btrim("category_suggestions"."label") <> '')),
	CONSTRAINT "category_suggestions_confidence_bps_check" CHECK ("category_suggestions"."confidence_bps" IS NULL OR "category_suggestions"."confidence_bps" BETWEEN 0 AND 10000),
	CONSTRAINT "category_suggestions_reason_check" CHECK ("category_suggestions"."reason" IS NULL OR (char_length("category_suggestions"."reason") <= 200 AND btrim("category_suggestions"."reason") <> '')),
	CONSTRAINT "category_suggestions_transaction_version_check" CHECK ("category_suggestions"."transaction_version" ~ '^[0-9]+$')
);
--> statement-breakpoint
ALTER TABLE "category_suggestion_rules" ADD CONSTRAINT "category_suggestion_rules_suggestion_id_category_suggestions_id_fk" FOREIGN KEY ("suggestion_id") REFERENCES "public"."category_suggestions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_suggestion_rules" ADD CONSTRAINT "category_suggestion_rules_rule_id_classification_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."classification_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_suggestions" ADD CONSTRAINT "category_suggestions_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_suggestions" ADD CONSTRAINT "category_suggestions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "category_suggestion_rules_rule_id_idx" ON "category_suggestion_rules" USING btree ("rule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "category_suggestions_current_key" ON "category_suggestions" USING btree ("transaction_id") WHERE "category_suggestions"."status" IN ('pending', 'conflict');--> statement-breakpoint
CREATE INDEX "category_suggestions_transaction_id_idx" ON "category_suggestions" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "category_suggestions_category_id_idx" ON "category_suggestions" USING btree ("category_id");