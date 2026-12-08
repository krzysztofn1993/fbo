-- Custom migration: Drizzle cannot declare an expression index with NULLS NOT
-- DISTINCT. A budget has one item per category and label, labels compared by
-- their key: `labelKeySql` in src/lib/catalog/label-sql.ts, lower case after
-- trimming the characters `String.prototype.trim` removes, written here as
-- escapes. Items without a label (null) in one category count as the same.
CREATE UNIQUE INDEX "budget_items_budget_id_category_id_label_key" ON "budget_items" USING btree ("budget_id", "category_id", lower(btrim("label", E'\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'))) NULLS NOT DISTINCT;
