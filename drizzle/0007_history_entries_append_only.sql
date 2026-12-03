-- Custom migration: Drizzle cannot declare triggers. History entries are
-- append-only, even for statements from outside the application: a row
-- trigger refuses UPDATE and DELETE. TRUNCATE has no row trigger and still
-- works, so the tests can empty the table. The function names the table from
-- TG_TABLE_NAME, so any other append-only table attaches the same function
-- with its own `<table>_append_only` trigger.
CREATE FUNCTION refuse_append_only_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;--> statement-breakpoint
CREATE TRIGGER history_entries_append_only
BEFORE UPDATE OR DELETE ON history_entries
FOR EACH ROW EXECUTE FUNCTION refuse_append_only_change();
