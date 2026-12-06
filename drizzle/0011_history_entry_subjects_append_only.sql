-- Custom migration: Drizzle cannot declare triggers. The subjects of history
-- entries are append-only like the entries themselves: a row trigger refuses
-- UPDATE and DELETE with the function from the migration of the entries,
-- which names this table. TRUNCATE has no row trigger and still works, so the
-- tests can empty the table.
CREATE TRIGGER history_entry_subjects_append_only
BEFORE UPDATE OR DELETE ON history_entry_subjects
FOR EACH ROW EXECUTE FUNCTION refuse_append_only_change();
