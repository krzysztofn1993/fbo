ALTER TABLE "accounts" ALTER COLUMN "reporting_scope" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "reporting_scope_override" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."reporting_scope";--> statement-breakpoint
CREATE TYPE "public"."reporting_scope" AS ENUM('personal', 'business');--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "reporting_scope" SET DATA TYPE "public"."reporting_scope" USING "reporting_scope"::"public"."reporting_scope";--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "reporting_scope_override" SET DATA TYPE "public"."reporting_scope" USING "reporting_scope_override"::"public"."reporting_scope";