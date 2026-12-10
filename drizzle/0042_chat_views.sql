-- Custom migration: the schema `chat`, the only data the chat role sees, as
-- views with explicit columns over the financial tables. They repeat the
-- report rules of src/lib/reporting/ (`part-rules-sql.ts`, `refunds-sql.ts`,
-- `view-sql.ts`), the classification state of
-- src/lib/transactions/classification-state-sql.ts, the effective person of
-- src/lib/catalog/person-sql.ts and the label key of
-- src/lib/catalog/label-sql.ts, whose trimmed characters are written here as
-- escapes; src/lib/chat/views.db.test.ts holds them to the reports. They never
-- read the legacy tables, the comment or the origin of a transaction, and
-- the description of a transaction is masked: a run of 11 digits or more,
-- with single spaces or dashes inside and an optional two-letter prefix (an
-- account or card number), becomes "[numer]". Enum values are given as text.
-- The comments are in English: they describe the views to the model.
CREATE SCHEMA chat;--> statement-breakpoint
COMMENT ON SCHEMA chat IS 'Read-only views of the household finance data for questions in the chat. Amounts are integers in the smallest unit of their currency (for example grosze for PLN); never add amounts of different currencies together.';--> statement-breakpoint

CREATE VIEW chat.persons (id, name) AS
SELECT p.id, p.name
FROM public.persons p;--> statement-breakpoint
COMMENT ON VIEW chat.persons IS 'The people of the household. Every account belongs to one person, and every transaction counts for one person (see transactions.effective_person_id).';--> statement-breakpoint
COMMENT ON COLUMN chat.persons.id IS 'ID of the person.';--> statement-breakpoint
COMMENT ON COLUMN chat.persons.name IS 'Name of the person, unique regardless of letter case.';--> statement-breakpoint

CREATE VIEW chat.accounts (id, name, type, currency, reporting_scope, person_id, person_name) AS
SELECT a.id, a.name, a.type::text, a.currency, a.reporting_scope::text, a.person_id, p.name
FROM public.accounts a
JOIN public.persons p ON p.id = a.person_id;--> statement-breakpoint
COMMENT ON VIEW chat.accounts IS 'The accounts. Each has one currency and one person, and a reporting scope its transactions take unless set on the transaction itself.';--> statement-breakpoint
COMMENT ON COLUMN chat.accounts.id IS 'ID of the account.';--> statement-breakpoint
COMMENT ON COLUMN chat.accounts.name IS 'Name of the account.';--> statement-breakpoint
COMMENT ON COLUMN chat.accounts.type IS 'Type of the account: bank, cash, investment, liability or other.';--> statement-breakpoint
COMMENT ON COLUMN chat.accounts.currency IS 'ISO 4217 code of the currency of the account and of all its transactions, for example PLN.';--> statement-breakpoint
COMMENT ON COLUMN chat.accounts.reporting_scope IS 'Reporting scope of the account: personal, business or excluded (excluded counts in no report).';--> statement-breakpoint
COMMENT ON COLUMN chat.accounts.person_id IS 'ID of the person the account belongs to (persons.id).';--> statement-breakpoint
COMMENT ON COLUMN chat.accounts.person_name IS 'Name of the person the account belongs to.';--> statement-breakpoint

CREATE VIEW chat.categories (id, parent_id, name, path, kind, type, selectable, is_refunds) AS
SELECT
  c.id,
  c.parent_id,
  c.name,
  CASE WHEN parent.id IS NULL THEN c.name ELSE parent.name || ' / ' || c.name END,
  c.kind::text,
  c.type::text,
  c.parent_id IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.categories child WHERE child.parent_id = c.id),
  coalesce(c.parent_id, c.id) IN (
    SELECT refunds.id FROM public.categories refunds WHERE refunds.builtin_role = 'refunds'
  )
FROM public.categories c
LEFT JOIN public.categories parent ON parent.id = c.parent_id;--> statement-breakpoint
COMMENT ON VIEW chat.categories IS 'The category tree: root categories and their subcategories, two levels at most. A labeled category is a root without subcategories whose parts carry a label instead.';--> statement-breakpoint
COMMENT ON COLUMN chat.categories.id IS 'ID of the category.';--> statement-breakpoint
COMMENT ON COLUMN chat.categories.parent_id IS 'ID of the root category above this one; null for a root category.';--> statement-breakpoint
COMMENT ON COLUMN chat.categories.name IS 'Name of the category, unique among its siblings regardless of letter case.';--> statement-breakpoint
COMMENT ON COLUMN chat.categories.path IS 'Full name: "Root" for a root category, "Root / Subcategory" for a subcategory.';--> statement-breakpoint
COMMENT ON COLUMN chat.categories.kind IS 'Kind of the category: income, expense or transfer. A part counts by the kind of its own category; transfers count as neither income nor expense.';--> statement-breakpoint
COMMENT ON COLUMN chat.categories.type IS 'standard, or labeled: the parts of a labeled category carry a label.';--> statement-breakpoint
COMMENT ON COLUMN chat.categories.selectable IS 'Whether a transaction can be classified into the category: a subcategory, or a root category without subcategories.';--> statement-breakpoint
COMMENT ON COLUMN chat.categories.is_refunds IS 'Whether this is the built-in refunds category (an income category) or a subcategory of it. Refunds count as income.';--> statement-breakpoint

CREATE VIEW chat.transactions (
  id, account_id, account_name, currency, booking_date, operation_date, month, amount_minor,
  description, effective_scope, effective_person_id, effective_person_name,
  classification_state, part_count, has_possible_duplicate
) AS
SELECT
  t.id,
  t.account_id,
  a.name,
  a.currency,
  t.booking_date,
  t.operation_date,
  to_char(t.booking_date, 'YYYY-MM'),
  t.amount_minor,
  regexp_replace(t.description, E'(\\m[A-Za-z]{2})?[0-9](?:[ -]?[0-9]){10,}', '[numer]', 'g'),
  coalesce(t.reporting_scope_override, a.reporting_scope)::text,
  coalesce(t.person_override_id, a.person_id),
  person.name,
  state.classification_state,
  state.part_count,
  EXISTS (
    SELECT 1 FROM public.possible_duplicates d
    WHERE d.first_transaction_id = t.id OR d.second_transaction_id = t.id
  )
FROM public.transactions t
JOIN public.accounts a ON a.id = t.account_id
JOIN public.persons person ON person.id = coalesce(t.person_override_id, a.person_id)
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN count(p.id) = 0 THEN 'unclassified'
      WHEN bool_and(p.approved) AND sum(p.amount_minor) = t.amount_minor THEN 'approved'
      ELSE 'needs_review'
    END AS classification_state,
    count(p.id)::integer AS part_count
  FROM public.transaction_parts p
  WHERE p.transaction_id = t.id
) state;--> statement-breakpoint
COMMENT ON VIEW chat.transactions IS 'One row per transaction. Only approved transactions count in the reports; use transaction_parts, category_month_totals or month_status for sums.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.id IS 'ID of the transaction.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.account_id IS 'ID of the account of the transaction (accounts.id).';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.account_name IS 'Name of the account of the transaction.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.currency IS 'Currency of the transaction, the currency of its account.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.booking_date IS 'Booking date; it places the transaction in a month.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.operation_date IS 'Date of the operation, when known; not used for months.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.month IS 'Month of the booking date as YYYY-MM.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.amount_minor IS 'Amount in the smallest unit of the currency: positive for money in, negative for money out.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.description IS 'Description from the bank or the user; long digit runs such as account and card numbers are replaced by [numer].';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.effective_scope IS 'Reporting scope the transaction counts in: personal, business or excluded. The report view all is personal and business together; excluded counts in no view.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.effective_person_id IS 'ID of the person the transaction counts for: set on the transaction, else the person of its account (persons.id).';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.effective_person_name IS 'Name of the person the transaction counts for.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.classification_state IS 'approved (every part approved and the parts add up to the amount), needs_review, or unclassified (no parts). Only approved transactions count in the reports.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.part_count IS 'Number of parts (category splits) of the transaction.';--> statement-breakpoint
COMMENT ON COLUMN chat.transactions.has_possible_duplicate IS 'Whether the transaction is marked as a possible duplicate of another one; it still counts.';--> statement-breakpoint

CREATE VIEW chat.transaction_parts (
  transaction_id, account_id, currency, month, effective_scope, effective_person_id,
  category_id, category_path, category_kind, amount_minor, label, label_key, counted_label,
  reporting_class, approved, transaction_approved, income_minor, expense_minor,
  refunds_income_minor, business_tax_minor, savings_investment_minor
) AS
SELECT
  p.transaction_id,
  t.account_id,
  t.currency,
  t.month,
  t.effective_scope,
  t.effective_person_id,
  p.category_id,
  c.path,
  c.kind,
  p.amount_minor,
  p.label,
  lower(btrim(counted.label, E'\u0009\u000a\u000b\u000c\u000d                  　﻿')),
  counted.label,
  p.reporting_class::text,
  p.approved,
  t.classification_state = 'approved',
  amounts.income_minor,
  amounts.expense_minor,
  CASE WHEN c.is_refunds THEN amounts.income_minor ELSE 0 END,
  CASE WHEN p.reporting_class = 'business_tax' THEN amounts.expense_minor ELSE 0 END,
  CASE WHEN p.reporting_class = 'savings_investment' THEN amounts.expense_minor ELSE 0 END
FROM public.transaction_parts p
JOIN chat.transactions t ON t.id = p.transaction_id
JOIN chat.categories c ON c.id = p.category_id
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN c.type <> 'labeled' THEN NULL
    WHEN coalesce(lower(btrim(p.label, E'\u0009\u000a\u000b\u000c\u000d                  　﻿')), '') = '' THEN 'Bez etykiety'
    ELSE p.label
  END AS label
) counted
CROSS JOIN LATERAL (
  SELECT
    CASE WHEN c.kind = 'income' AND t.classification_state = 'approved'
      THEN p.amount_minor ELSE 0 END AS income_minor,
    CASE WHEN c.kind = 'expense' AND t.classification_state = 'approved'
      THEN -p.amount_minor ELSE 0 END AS expense_minor
) amounts;--> statement-breakpoint
COMMENT ON VIEW chat.transaction_parts IS 'One row per part of a transaction: the share of its amount in one category, with the grouping columns of the transaction repeated. Sum income_minor and expense_minor for totals by account, person, category or label; they are already 0 for parts that do not count. To match a report view, filter effective_scope: all = personal and business, never excluded.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.transaction_id IS 'ID of the transaction of the part (transactions.id).';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.account_id IS 'ID of the account of the transaction.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.currency IS 'Currency of the transaction.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.month IS 'Month of the booking date of the transaction as YYYY-MM.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.effective_scope IS 'Reporting scope of the transaction: personal, business or excluded.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.effective_person_id IS 'ID of the person the transaction counts for (persons.id).';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.category_id IS 'ID of the category of the part (categories.id).';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.category_path IS 'Full name of the category of the part, "Root / Subcategory".';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.category_kind IS 'Kind of the category of the part: income, expense or transfer.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.amount_minor IS 'Amount of the part with the sign of the transaction (negative for money out).';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.label IS 'Label of the part as stored, in a labeled category; null otherwise.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.label_key IS 'Key of counted_label: trimmed and in lower case. Compare and group labels by this key.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.counted_label IS 'Label the part counts under in the reports: its label in a labeled category, "Bez etykiety" when it has none there, null in other categories.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.reporting_class IS 'Reporting class of the part: standard, business_tax, business_expense or savings_investment.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.approved IS 'Whether the part itself is approved.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.transaction_approved IS 'Whether the whole transaction is approved; only then does the part count in the reports.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.income_minor IS 'What the part adds to income: its amount in an income category of an approved transaction, else 0.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.expense_minor IS 'What the part adds to expense: minus its amount in an expense category of an approved transaction, else 0. A refund booked in an expense category is negative here and lowers the expense.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.refunds_income_minor IS 'The share of income_minor in the built-in refunds category or a subcategory of it, else 0.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.business_tax_minor IS 'expense_minor when the reporting class is business_tax, else 0.';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_parts.savings_investment_minor IS 'expense_minor when the reporting class is savings_investment, else 0.';--> statement-breakpoint

CREATE VIEW chat.category_month_totals (
  view, month, currency, root_id, root_name, category_id, category_path, label_key, label,
  income_minor, refunds_income_minor, expense_minor, business_tax_minor, savings_investment_minor
) AS
SELECT
  v.view,
  p.month,
  p.currency,
  root.id,
  root.name,
  p.category_id,
  p.category_path,
  p.label_key,
  min(min(p.counted_label)) OVER (PARTITION BY v.view, p.currency, p.category_id, p.label_key),
  sum(p.income_minor),
  sum(p.refunds_income_minor),
  sum(p.expense_minor),
  sum(p.business_tax_minor),
  sum(p.savings_investment_minor)
FROM chat.transaction_parts p
JOIN (VALUES ('all'::text), ('personal'::text), ('business'::text)) AS v (view)
  ON (v.view = 'all' AND p.effective_scope <> 'excluded') OR v.view = p.effective_scope
JOIN chat.categories c ON c.id = p.category_id
JOIN chat.categories root ON root.id = coalesce(c.parent_id, c.id)
WHERE p.transaction_approved AND p.category_kind IN ('income', 'expense')
GROUP BY v.view, p.month, p.currency, root.id, root.name, p.category_id, p.category_path, p.label_key;--> statement-breakpoint
COMMENT ON VIEW chat.category_month_totals IS 'The numbers of the reports by category: one row per report view, month, currency, category and label key, from approved transactions only, as the month overview and the annual report count. Filter one view; the sums of a view, month and currency equal its month totals. Amounts only, so rows can be summed safely.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.view IS 'Report view: all (personal and business together), personal or business. Every row appears in all and in its own scope, so always filter one view.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.month IS 'Month as YYYY-MM.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.currency IS 'Currency of the amounts.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.root_id IS 'ID of the root category: the category itself, or the root above it.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.root_name IS 'Name of the root category.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.category_id IS 'ID of the own category of the parts.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.category_path IS 'Full name of the own category of the parts, "Root / Subcategory".';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.label_key IS 'Key of the label (trimmed, lower case) in a labeled category; null in other categories.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.label IS 'Spelling of the label, the same in every month; null outside a labeled category.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.income_minor IS 'Income of the category, label and month.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.refunds_income_minor IS 'The share of income_minor in the built-in refunds category.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.expense_minor IS 'Expense of the category, label and month (positive; a refund in an expense category lowers it, possibly below 0).';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.business_tax_minor IS 'The share of expense_minor with the reporting class business_tax.';--> statement-breakpoint
COMMENT ON COLUMN chat.category_month_totals.savings_investment_minor IS 'The share of expense_minor with the reporting class savings_investment.';--> statement-breakpoint

CREATE VIEW chat.month_status (
  view, month, currency, transaction_count, approved_count, needs_review_count,
  unclassified_count, pending_amount_minor
) AS
SELECT
  v.view,
  t.month,
  t.currency,
  count(*),
  count(*) FILTER (WHERE t.classification_state = 'approved'),
  count(*) FILTER (WHERE t.classification_state = 'needs_review'),
  count(*) FILTER (WHERE t.classification_state = 'unclassified'),
  coalesce(sum(t.amount_minor) FILTER (WHERE t.classification_state <> 'approved'), 0)
FROM chat.transactions t
JOIN (VALUES ('all'::text), ('personal'::text), ('business'::text)) AS v (view)
  ON (v.view = 'all' AND t.effective_scope <> 'excluded') OR v.view = t.effective_scope
GROUP BY v.view, t.month, t.currency;--> statement-breakpoint
COMMENT ON VIEW chat.month_status IS 'How complete the classification of a month is: one row per report view, month and currency with transactions. Report the transactions that are not approved with every answer about amounts, since they do not count yet.';--> statement-breakpoint
COMMENT ON COLUMN chat.month_status.view IS 'Report view: all (personal and business together), personal or business.';--> statement-breakpoint
COMMENT ON COLUMN chat.month_status.month IS 'Month as YYYY-MM.';--> statement-breakpoint
COMMENT ON COLUMN chat.month_status.currency IS 'Currency of the transactions.';--> statement-breakpoint
COMMENT ON COLUMN chat.month_status.transaction_count IS 'Number of transactions.';--> statement-breakpoint
COMMENT ON COLUMN chat.month_status.approved_count IS 'Number of approved transactions, the only ones that count in the amounts.';--> statement-breakpoint
COMMENT ON COLUMN chat.month_status.needs_review_count IS 'Number of transactions with parts that are not approved yet.';--> statement-breakpoint
COMMENT ON COLUMN chat.month_status.unclassified_count IS 'Number of transactions without parts.';--> statement-breakpoint
COMMENT ON COLUMN chat.month_status.pending_amount_minor IS 'Sum of the amounts of the transactions that are not approved, with their signs.';--> statement-breakpoint

CREATE VIEW chat.business_tax_labels (category_id, label_key, label) AS
SELECT
  p.category_id,
  lower(btrim(p.label, E'\u0009\u000a\u000b\u000c\u000d                  　﻿')),
  min(p.label)
FROM public.transaction_parts p
WHERE p.approved AND p.reporting_class = 'business_tax' AND p.label IS NOT NULL
GROUP BY p.category_id, lower(btrim(p.label, E'\u0009\u000a\u000b\u000c\u000d                  　﻿'));--> statement-breakpoint
COMMENT ON VIEW chat.business_tax_labels IS 'The labels that have the reporting class business_tax in an approved part, one row per category and label key. A part with such a label usually takes business_tax too.';--> statement-breakpoint
COMMENT ON COLUMN chat.business_tax_labels.category_id IS 'ID of the labeled category (categories.id).';--> statement-breakpoint
COMMENT ON COLUMN chat.business_tax_labels.label_key IS 'Key of the label: trimmed and in lower case.';--> statement-breakpoint
COMMENT ON COLUMN chat.business_tax_labels.label IS 'A spelling of the label.';
