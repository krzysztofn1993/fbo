ALTER TYPE "public"."history_entry_kind" ADD VALUE 'category_created';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'category_updated';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'category_reordered';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'category_labels_enabled';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'category_labels_disabled';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'category_deleted';--> statement-breakpoint
ALTER TYPE "public"."history_entry_kind" ADD VALUE 'label_renamed';