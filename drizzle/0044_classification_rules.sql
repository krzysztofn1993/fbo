CREATE TYPE "public"."classification_rule_kind" AS ENUM('description_pattern', 'counterparty_exact');--> statement-breakpoint
CREATE TYPE "public"."classification_rule_origin" AS ENUM('manual', 'transaction', 'history_proposal', 'legacy');--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'rule_created';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'rule_deleted';--> statement-breakpoint
ALTER TYPE "public"."history_subject_kind" ADD VALUE 'classification_rule';--> statement-breakpoint
CREATE TABLE "classification_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" "classification_rule_kind" NOT NULL,
	"pattern" text,
	"counterparty_name" text,
	"category_id" uuid NOT NULL,
	"label" text,
	"reporting_class" "reporting_class" DEFAULT 'standard' NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"direction" "fixed_plan_direction",
	"account_id" uuid,
	"origin" "classification_rule_origin" NOT NULL,
	"source_transaction_id" uuid,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classification_rules_priority_check" CHECK ("classification_rules"."priority" >= 0 AND "classification_rules"."priority" <= 10000),
	CONSTRAINT "classification_rules_pattern_check" CHECK ("classification_rules"."pattern" IS NULL OR (char_length("classification_rules"."pattern") <= 256 AND "classification_rules"."pattern" <> '')),
	CONSTRAINT "classification_rules_counterparty_name_check" CHECK ("classification_rules"."counterparty_name" IS NULL OR (char_length("classification_rules"."counterparty_name") <= 200 AND btrim("classification_rules"."counterparty_name") <> '')),
	CONSTRAINT "classification_rules_kind_check" CHECK (("classification_rules"."kind" = 'description_pattern' AND "classification_rules"."pattern" IS NOT NULL AND "classification_rules"."counterparty_name" IS NULL)
        OR ("classification_rules"."kind" = 'counterparty_exact' AND "classification_rules"."counterparty_name" IS NOT NULL AND "classification_rules"."pattern" IS NULL)),
	CONSTRAINT "classification_rules_label_check" CHECK ("classification_rules"."label" IS NULL OR (char_length("classification_rules"."label") <= 200 AND btrim("classification_rules"."label") <> '')),
	CONSTRAINT "classification_rules_usage_count_check" CHECK ("classification_rules"."usage_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "classification_rules" ADD CONSTRAINT "classification_rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classification_rules" ADD CONSTRAINT "classification_rules_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classification_rules" ADD CONSTRAINT "classification_rules_source_transaction_id_transactions_id_fk" FOREIGN KEY ("source_transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "classification_rules_category_id_idx" ON "classification_rules" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "classification_rules_account_id_idx" ON "classification_rules" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "classification_rules_kind_priority_idx" ON "classification_rules" USING btree ("kind","priority") WHERE "classification_rules"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "classification_rules_source_transaction_id_idx" ON "classification_rules" USING btree ("source_transaction_id");