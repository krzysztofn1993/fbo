-- Custom migration: every transaction that exists before the origin was
-- recorded came from the migration of the old version, since adding a
-- transaction by hand arrives together with the origin. They get that origin
-- before the next migration makes the column NOT NULL, so this runs on a
-- database with migrated transactions too.
UPDATE "transactions" SET "origin" = 'legacy_migration' WHERE "origin" IS NULL;
