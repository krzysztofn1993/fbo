-- Custom migration: the next migration drops the value "excluded" from the
-- type reporting_scope, which PostgreSQL does by recreating the type and
-- casting accounts.reporting_scope and transactions.reporting_scope_override
-- through text. It refuses to retype a column a view reads, so this drops the
-- five views of the schema `chat` that read those columns, the dependent ones
-- first. The migration after the next recreates them with their comments; all
-- three run in the one transaction of the migrator.
DROP VIEW chat.month_status;--> statement-breakpoint
DROP VIEW chat.category_month_totals;--> statement-breakpoint
DROP VIEW chat.transaction_parts;--> statement-breakpoint
DROP VIEW chat.transactions;--> statement-breakpoint
DROP VIEW chat.accounts;
