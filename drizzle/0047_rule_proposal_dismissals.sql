CREATE TABLE "rule_proposal_dismissals" (
	"normalized_description" text NOT NULL,
	"direction" "fixed_plan_direction" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_proposal_dismissals_normalized_description_direction_pk" PRIMARY KEY("normalized_description","direction"),
	CONSTRAINT "rule_proposal_dismissals_normalized_description_check" CHECK (char_length("rule_proposal_dismissals"."normalized_description") <= 2000 AND btrim("rule_proposal_dismissals"."normalized_description") <> '')
);
