-- Custom migration: the function of the starter rows takes the new name of
-- the app, Kasa Nostra, which Drizzle cannot express. Only the name changes:
-- the function keeps its body and its rights, and no row is touched. The
-- migrations 0013 and 0024, which create, replace and call it, are applied
-- already and keep the old name; on a fresh database they run before this
-- one, so the old name exists there until here.
ALTER FUNCTION public.fbo_seed_starter_rows() RENAME TO kasa_nostra_seed_starter_rows;
