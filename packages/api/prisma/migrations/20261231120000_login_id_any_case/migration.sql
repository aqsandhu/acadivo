-- A login ID signs in in any letter case, so two IDs that differ only in case must be impossible.
-- (An index on an expression cannot be written in schema.prisma; Prisma leaves it alone.)
CREATE UNIQUE INDEX "User_uniqueId_lower_key" ON "User" (lower("uniqueId"));
