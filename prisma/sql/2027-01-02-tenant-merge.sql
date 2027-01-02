-- Merge duplicate tenants: additive only. Existing tenants keep mergedIntoId = NULL.
-- Run BEFORE deploying the code that uses it.
-- Apply with: prisma db execute --file prisma/sql/2027-01-02-tenant-merge.sql
BEGIN;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "mergedIntoId" TEXT;

-- CreateTable
CREATE TABLE "TenantMerge" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "keptTenantId" TEXT NOT NULL,
    "mergedTenantId" TEXT NOT NULL,
    "mergedById" TEXT,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantMerge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TenantNotDuplicate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tenantAId" TEXT NOT NULL,
    "tenantBId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantNotDuplicate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TenantMerge_organizationId_idx" ON "TenantMerge"("organizationId");

-- CreateIndex
CREATE INDEX "TenantMerge_keptTenantId_idx" ON "TenantMerge"("keptTenantId");

-- CreateIndex
CREATE INDEX "TenantNotDuplicate_organizationId_idx" ON "TenantNotDuplicate"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "TenantNotDuplicate_tenantAId_tenantBId_key" ON "TenantNotDuplicate"("tenantAId", "tenantBId");

-- CreateIndex
CREATE INDEX "Tenant_mergedIntoId_idx" ON "Tenant"("mergedIntoId");

-- AddForeignKey
ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantMerge" ADD CONSTRAINT "TenantMerge_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantNotDuplicate" ADD CONSTRAINT "TenantNotDuplicate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Only the app's own database connection may read these (they hold guest data).
ALTER TABLE "TenantMerge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TenantNotDuplicate" ENABLE ROW LEVEL SECURITY;

COMMIT;
