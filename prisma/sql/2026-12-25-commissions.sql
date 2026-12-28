-- Commissions: additive only (2 new types, 3 new tables, new columns with defaults).
-- Apply with: prisma db execute --file prisma/sql/2026-12-25-commissions.sql
-- Existing bookings get no commission terms, so nothing is owed on them.
BEGIN;

-- CreateEnum
CREATE TYPE "CommissionType" AS ENUM ('PERCENT', 'FIXED');

-- CreateEnum
CREATE TYPE "BrokerPayPlan" AS ENUM ('FIRST_MONTH', 'MONTHLY', 'CHECKOUT');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "brokerMonthlyPlan" "BrokerPayPlan" NOT NULL DEFAULT 'FIRST_MONTH',
ADD COLUMN     "brokerMonthlyRate" DECIMAL(5,2) NOT NULL DEFAULT 100;

-- AlterTable
ALTER TABLE "Reservation" ADD COLUMN     "brokerCommissionType" "CommissionType" NOT NULL DEFAULT 'PERCENT',
ADD COLUMN     "brokerCommissionValue" DECIMAL(10,3) NOT NULL DEFAULT 0,
ADD COLUMN     "brokerId" TEXT,
ADD COLUMN     "brokerPayPlan" "BrokerPayPlan" NOT NULL DEFAULT 'CHECKOUT',
ADD COLUMN     "channelCommissionRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "BankTransaction" ADD COLUMN     "brokerPayoutId" TEXT;

-- CreateTable
CREATE TABLE "ChannelCommission" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "rate" DECIMAL(5,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelCommission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Broker" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "notes" TEXT,
    "commissionType" "CommissionType" NOT NULL DEFAULT 'PERCENT',
    "commissionValue" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "bankAccountName" TEXT,
    "bankName" TEXT,
    "accountNumber" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Broker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrokerPayout" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "brokerId" TEXT NOT NULL,
    "amount" DECIMAL(10,3) NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "method" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "propertyId" TEXT,
    "reference" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrokerPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChannelCommission_organizationId_source_key" ON "ChannelCommission"("organizationId", "source");

-- CreateIndex
CREATE INDEX "Broker_organizationId_idx" ON "Broker"("organizationId");

-- CreateIndex
CREATE INDEX "BrokerPayout_organizationId_date_idx" ON "BrokerPayout"("organizationId", "date");

-- CreateIndex
CREATE INDEX "BrokerPayout_brokerId_idx" ON "BrokerPayout"("brokerId");

-- CreateIndex
CREATE INDEX "Reservation_brokerId_idx" ON "Reservation"("brokerId");

-- CreateIndex
CREATE UNIQUE INDEX "BankTransaction_brokerPayoutId_key" ON "BankTransaction"("brokerPayoutId");

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_brokerId_fkey" FOREIGN KEY ("brokerId") REFERENCES "Broker"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelCommission" ADD CONSTRAINT "ChannelCommission_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Broker" ADD CONSTRAINT "Broker_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrokerPayout" ADD CONSTRAINT "BrokerPayout_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrokerPayout" ADD CONSTRAINT "BrokerPayout_brokerId_fkey" FOREIGN KEY ("brokerId") REFERENCES "Broker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankTransaction" ADD CONSTRAINT "BankTransaction_brokerPayoutId_fkey" FOREIGN KEY ("brokerPayoutId") REFERENCES "BrokerPayout"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Existing roles: broker access follows vendor access, the commission report
-- follows the P&L report. A key a role already has is left as it is.
UPDATE "Role" SET "permissions" = jsonb_build_object(
  'brokers',            COALESCE("permissions"->>'vendors', 'NONE'),
  'report:commissions', COALESCE("permissions"->>'report:pnl-by-building', 'NONE')
) || "permissions";

COMMIT;
