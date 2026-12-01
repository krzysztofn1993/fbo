-- Custom migration: the description search of the transaction list matches
-- without diacritics ("zabka" finds "Żabka") through unaccent(). The extension
-- is trusted, so the owner of the database can create it without superuser.
CREATE EXTENSION IF NOT EXISTS unaccent;
