ALTER TYPE "public"."history_entry_kind" ADD VALUE 'transaction_person_changed';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'transaction_scope_changed';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'transaction_comment_changed';--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "person_override_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "comment" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_person_override_id_persons_id_fk" FOREIGN KEY ("person_override_id") REFERENCES "public"."persons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transactions_person_override_id_idx" ON "transactions" USING btree ("person_override_id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_comment_check" CHECK ("transactions"."comment" IS NULL OR (char_length("transactions"."comment") <= 1000 AND btrim("transactions"."comment") <> ''));