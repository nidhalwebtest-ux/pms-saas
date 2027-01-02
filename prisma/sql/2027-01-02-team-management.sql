-- Team management: additive only. Every new column is empty (or an empty list), so
-- existing employees keep exactly the access they have today.
-- Run BEFORE deploying the code that uses it.
-- Apply with: prisma db execute --schema prisma/schema.prisma --file prisma/sql/2027-01-02-team-management.sql
BEGIN;

-- Employee details, personal permission exceptions, and deactivation.
ALTER TABLE "User" ADD COLUMN     "deactivatedAt" TIMESTAMP(3),
ADD COLUMN     "jobTitle" TEXT,
ADD COLUMN     "permissionOverrides" JSONB;

-- Invitations can carry a custom role and the buildings the person may see.
ALTER TABLE "Invitation" ADD COLUMN     "propertyIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "roleId" TEXT;

ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
