ALTER TYPE "public"."history_entry_kind" ADD VALUE 'person_created';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'person_renamed';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'person_deleted';--> statement-breakpoint
ALTER TYPE "public"."history_subject_kind" ADD VALUE 'person';--> statement-breakpoint
CREATE TABLE "persons" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_person_id_persons_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_person_id_idx" ON "accounts" USING btree ("person_id");