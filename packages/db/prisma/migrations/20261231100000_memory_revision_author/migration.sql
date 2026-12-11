-- Additive: the previous release never reads this column.
ALTER TABLE "memory_revisions" ADD COLUMN "authorUserId" TEXT;
