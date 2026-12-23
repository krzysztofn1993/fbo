-- Custom migration: two more views of the schema `chat`, over the tags the
-- user puts on whole transactions, so that the chat can count one of them. The
-- other views stay as they are. A tag is shown by its name only: the colour
-- and the key of the name mean nothing outside the app. No grant here: the
-- default privileges that `npm run db:chat-role` sets for the owner give the
-- chat role SELECT on new views. The comments are in English: they describe
-- the views to the model.
CREATE VIEW chat.tags (id, name) AS
SELECT g.id, g.name
FROM public.tags g;--> statement-breakpoint
COMMENT ON VIEW chat.tags IS 'The tags: marks the user puts on whole transactions to find a group of them later, such as one trip. A tag is neither a category nor a label and changes no total. See transaction_tags for the transactions of a tag.';--> statement-breakpoint
COMMENT ON COLUMN chat.tags.id IS 'ID of the tag.';--> statement-breakpoint
COMMENT ON COLUMN chat.tags.name IS 'Name of the tag as the user wrote it, unique regardless of letter case and Polish diacritics.';--> statement-breakpoint

CREATE VIEW chat.transaction_tags (transaction_id, tag_id, tag_name) AS
SELECT l.transaction_id, l.tag_id, g.name
FROM public.transaction_tags l
JOIN public.tags g ON g.id = l.tag_id;--> statement-breakpoint
COMMENT ON VIEW chat.transaction_tags IS 'One row per tag on a transaction, approved or not; a transaction without tags has no row. For the amounts of a tag join transaction_parts by transaction_id; for the classification state join transactions by its id. A transaction with two tags has two rows, so never add amounts up across tags: for several tags together take each transaction once, with WHERE transaction_id IN (SELECT transaction_id FROM transaction_tags WHERE ...).';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_tags.transaction_id IS 'ID of the transaction (transactions.id, transaction_parts.transaction_id).';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_tags.tag_id IS 'ID of the tag (tags.id).';--> statement-breakpoint
COMMENT ON COLUMN chat.transaction_tags.tag_name IS 'Name of the tag.';
