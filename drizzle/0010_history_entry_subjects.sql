CREATE TYPE "public"."history_subject_kind" AS ENUM('account', 'category');--> statement-breakpoint
CREATE TABLE "history_entry_subjects" (
	"entry_id" uuid NOT NULL,
	"subject_kind" "history_subject_kind" NOT NULL,
	"subject_id" uuid NOT NULL,
	CONSTRAINT "history_entry_subjects_entry_id_subject_kind_subject_id_pk" PRIMARY KEY("entry_id","subject_kind","subject_id")
);
--> statement-breakpoint
ALTER TABLE "history_entry_subjects" ADD CONSTRAINT "history_entry_subjects_entry_id_history_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."history_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "history_entry_subjects_subject_kind_subject_id_entry_id_idx" ON "history_entry_subjects" USING btree ("subject_kind","subject_id","entry_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "history_entries_batch_id_idx" ON "history_entries" USING btree ("batch_id");