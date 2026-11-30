
-- Test: Composite Primary Key
-- Check if the database prevents duplicate part-product relationships.
-- Expected result: UNIQUE constraint failed.

BEGIN;

INSERT INTO "Part relation" ("part id", "product id")
SELECT "part id", "product id"
FROM "Part relation"
LIMIT 1;

ROLLBACK;
