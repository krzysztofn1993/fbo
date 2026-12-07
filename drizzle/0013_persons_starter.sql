-- Custom migration: what Drizzle cannot declare for the people. Names of
-- people are unique regardless of case. The function inserts the starter
-- person when there is none; it is the one source of the starter rows for a
-- fresh database, for the test helper that empties the tables and for the
-- preparation of the browser tests. The name is a starting value of user data,
-- which the user may change, and the code never compares it. Every account
-- that exists already gets the starter person before the next migration makes
-- the column NOT NULL, so this runs on a database with migrated accounts too.
CREATE UNIQUE INDEX "persons_lower_name_key" ON "persons" USING btree (lower("name"));--> statement-breakpoint
CREATE FUNCTION fbo_seed_starter_rows() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM persons) THEN
    INSERT INTO persons (name) VALUES ('Wspólne');
  END IF;
END
$$;--> statement-breakpoint
SELECT fbo_seed_starter_rows();--> statement-breakpoint
UPDATE "accounts" SET "person_id" = (SELECT "id" FROM "persons" ORDER BY "id" LIMIT 1) WHERE "person_id" IS NULL;
