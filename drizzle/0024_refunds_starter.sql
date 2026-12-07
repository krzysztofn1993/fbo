-- Custom migration: the built-in income category of refunds joins the starter
-- rows. The function of the starter rows now also inserts it, labeled, last
-- among the root categories, when no category has the role `refunds`; it
-- stays the one source of the starter rows for a fresh database, for the test
-- helper that empties the tables and for the preparation of the browser
-- tests. Its name is a starting value of user data, which the user may change;
-- the code recognises the category by its role, never by its name. A root
-- category that already has that name would break the unique sibling names,
-- so the function stops with a message that says so. Called once here, so a
-- database with migrated data gets the category too.
CREATE OR REPLACE FUNCTION fbo_seed_starter_rows() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM persons) THEN
    INSERT INTO persons (name) VALUES ('Wspólne');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM categories WHERE builtin_role = 'refunds') THEN
    IF EXISTS (SELECT 1 FROM categories WHERE parent_id IS NULL AND lower(name) = lower('Zwroty')) THEN
      RAISE EXCEPTION 'A root category is already named "Zwroty", the name of the built-in category of refunds. Rename that root category, then run the migrations again.';
    END IF;
    INSERT INTO categories (name, kind, type, position, builtin_role)
      SELECT 'Zwroty', 'income', 'labeled', coalesce(max(position) + 1, 0), 'refunds'
      FROM categories
      WHERE parent_id IS NULL;
  END IF;
END
$$;--> statement-breakpoint
SELECT fbo_seed_starter_rows();
