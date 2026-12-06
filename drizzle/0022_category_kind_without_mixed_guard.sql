-- Custom migration: the next migration drops the kind "mixed" from
-- category_kind, which PostgreSQL does by recreating the type and casting the
-- column through text. A category of that kind would fail the cast with an
-- error that does not say what to do, so this stops first and names the
-- categories; change their kind and migrate again. No category of the old
-- version has that kind.
DO $$
DECLARE
  mixed_names text;
BEGIN
  SELECT string_agg(format('"%s"', name), ', ' ORDER BY name)
    INTO mixed_names
    FROM categories
    WHERE kind::text = 'mixed';
  IF mixed_names IS NOT NULL THEN
    RAISE EXCEPTION 'The category kind "mixed" is no longer supported, but categories % have it. Give each of them the kind income, expense or transfer, then run the migrations again.', mixed_names;
  END IF;
END
$$;
