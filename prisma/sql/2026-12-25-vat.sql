-- VAT feature: additive columns only. Apply with prisma db execute, NOT db push
-- (db push would drop the BlogPost tables, which are not in this schema).
BEGIN;

ALTER TABLE "Invoice" ADD COLUMN     "vatInclusive" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "InvoiceLineItem" ADD COLUMN     "vatAmount" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

ALTER TABLE "Organization" ADD COLUMN     "vatEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "vatNumber" TEXT,
ADD COLUMN     "vatPricesInclude" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 5;

ALTER TABLE "Property" ADD COLUMN     "vatOnDaily" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "vatOnMonthly" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Reservation" ADD COLUMN     "vatInclusive" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "ReservationUnit" ADD COLUMN     "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

ALTER TABLE "Return" ADD COLUMN     "taxAmount" DECIMAL(10,3) NOT NULL DEFAULT 0;

ALTER TABLE "ReturnLineItem" ADD COLUMN     "vatAmount" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

COMMIT;
