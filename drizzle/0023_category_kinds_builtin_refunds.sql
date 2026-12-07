CREATE TYPE "public"."category_builtin_role" AS ENUM('refunds');--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'label_spellings_unified';--> statement-breakpoint
ALTER TABLE "categories" ALTER COLUMN "kind" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."category_kind";--> statement-breakpoint
CREATE TYPE "public"."category_kind" AS ENUM('income', 'expense', 'transfer');--> statement-breakpoint
ALTER TABLE "categories" ALTER COLUMN "kind" SET DATA TYPE "public"."category_kind" USING "kind"::"public"."category_kind";--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "builtin_role" "category_builtin_role";--> statement-breakpoint
CREATE UNIQUE INDEX "categories_builtin_role_key" ON "categories" USING btree ("builtin_role") WHERE "categories"."builtin_role" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_builtin_refunds_check" CHECK ("categories"."builtin_role" IS NULL OR ("categories"."parent_id" IS NULL AND "categories"."kind" = 'income' AND "categories"."type" = 'labeled'));