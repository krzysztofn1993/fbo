CREATE TABLE "legacy_classification_rule_map" (
	"legacy_id" uuid PRIMARY KEY NOT NULL,
	"rule_id" uuid NOT NULL,
	"migrated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legacy_classification_rule_map_rule_id_key" UNIQUE("rule_id")
);
--> statement-breakpoint
ALTER TABLE "legacy_classification_rule_map" ADD CONSTRAINT "legacy_classification_rule_map_rule_id_classification_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."classification_rules"("id") ON DELETE cascade ON UPDATE no action;