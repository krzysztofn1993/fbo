CREATE TYPE "public"."model_suggestion_outcome" AS ENUM('suggested', 'no_suggestion', 'invalid_answer');--> statement-breakpoint
CREATE TABLE "model_suggestion_attempts" (
	"transaction_id" uuid PRIMARY KEY NOT NULL,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" "model_suggestion_outcome" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "model_suggestion_attempts" ADD CONSTRAINT "model_suggestion_attempts_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;