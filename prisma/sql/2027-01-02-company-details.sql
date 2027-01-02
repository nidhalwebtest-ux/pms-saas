-- Company details for PDFs: additive only. New columns are empty, so nothing changes
-- until a company fills them in (Settings → Organization).
-- Run BEFORE deploying the code that uses it.
-- Apply with: prisma db execute --schema prisma/schema.prisma --file prisma/sql/2027-01-02-company-details.sql
BEGIN;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "crNumber" TEXT,
ADD COLUMN     "nameAr" TEXT,
ADD COLUMN     "pdfInvoiceTerms" TEXT,
ADD COLUMN     "pdfInvoiceTermsAr" TEXT,
ADD COLUMN     "pdfReservationTerms" TEXT,
ADD COLUMN     "pdfReservationTermsAr" TEXT,
ADD COLUMN     "pdfStampPath" TEXT;

-- Private bucket for stamp/signature images (1 MB, images only). No access rules are
-- added: only the server can read or write it.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('company-stamps', 'company-stamps', false, 1048576, ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

COMMIT;
