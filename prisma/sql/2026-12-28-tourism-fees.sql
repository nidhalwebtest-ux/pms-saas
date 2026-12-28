-- Tourism fee (4%) and service charge (8%): additive only, every column has a default.
-- Apply with: prisma db execute --file prisma/sql/2026-12-28-tourism-fees.sql
-- Both fees start turned off, and existing bookings and invoices keep 0 fees.
BEGIN;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "serviceCharge" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "tourismFee" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "vatOnFees" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "InvoiceLineItem" ADD COLUMN     "serviceAmount" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "serviceRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tourismAmount" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "tourismRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "serviceChargeEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "serviceChargeRate" DECIMAL(5,2) NOT NULL DEFAULT 8,
ADD COLUMN     "tourismFeeEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tourismFeeRate" DECIMAL(5,2) NOT NULL DEFAULT 4,
ADD COLUMN     "vatOnFees" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "feesOnDaily" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "feesOnMonthly" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Reservation" ADD COLUMN     "serviceCharge" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "tourismFee" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "vatOnFees" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "ReservationUnit" ADD COLUMN     "serviceRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tourismRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Return" ADD COLUMN     "serviceCharge" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "tourismFee" DECIMAL(10,3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ReturnLineItem" ADD COLUMN     "serviceAmount" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "serviceRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tourismAmount" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "tourismRate" DECIMAL(5,2) NOT NULL DEFAULT 0;


-- Existing roles: the new report follows the VAT report. A key a role already has is left as it is.
UPDATE "Role" SET "permissions" = jsonb_build_object(
  'report:tourism-fees', COALESCE("permissions"->>'report:vat-summary', 'NONE')
) || "permissions";

COMMIT;
