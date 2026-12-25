import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { accommodationVatRate, computeVat, serviceVatRate, type VatOrgSettings } from "@/lib/vat";

/* DB side of VAT. All arithmetic lives in lib/vat.ts. */

type Db = Prisma.TransactionClient | typeof prisma;

export async function loadVatOrg(orgId: string, db: Db = prisma): Promise<VatOrgSettings> {
  const org = await db.organization.findUniqueOrThrow({
    where:  { id: orgId },
    select: { vatEnabled: true, vatRate: true, vatPricesInclude: true },
  });
  return { ...org, vatRate: Number(org.vatRate) };
}

/** Current VAT terms for a set of units: what a new booking snapshots. */
export async function loadUnitVat(
  orgId: string,
  unitIds: string[],
  rateType: "daily" | "monthly",
  db: Db = prisma,
): Promise<{ inclusive: boolean; rateOf: (unitId: string) => number }> {
  const org = await loadVatOrg(orgId, db);
  if (!org.vatEnabled) return { inclusive: org.vatPricesInclude, rateOf: () => 0 };
  const units = await db.unit.findMany({
    where:  { id: { in: unitIds }, property: { organizationId: orgId } },
    select: { id: true, property: { select: { vatOnDaily: true, vatOnMonthly: true } } },
  });
  const rates = new Map(units.map((u) => [u.id, accommodationVatRate(org, u.property, rateType)]));
  return {
    inclusive: org.vatPricesInclude,
    rateOf: (unitId) => {
      const rate = rates.get(unitId);
      if (rate === undefined) throw new Error(`Unit ${unitId} not found for VAT.`);
      return rate;
    },
  };
}

/** VAT rate for a line added by hand: rent follows the invoice, services are taxable. */
export async function manualLineVatRate(orgId: string, invoiceId: string, category: string): Promise<number> {
  if (category !== "ROOM_CHARGE") return serviceVatRate(await loadVatOrg(orgId));
  const rent = await prisma.invoiceLineItem.findFirst({
    where:   { invoiceId, category: "ROOM_CHARGE" },
    orderBy: { sortOrder: "asc" },
    select:  { vatRate: true },
  });
  return Number(rent?.vatRate ?? 0);
}

/**
 * Recompute an invoice's totals and per-line VAT from its line items.
 * Pass discountAmount to change the discount at the same time.
 */
export async function recalcInvoiceTotals(
  tx: Prisma.TransactionClient,
  invoiceId: string,
  discountAmount?: number,
) {
  const invoice = await tx.invoice.findUniqueOrThrow({
    where:  { id: invoiceId },
    select: {
      discountAmount: true, amountPaid: true, creditedAmount: true, vatInclusive: true,
      lineItems: { select: { id: true, lineTotal: true, vatRate: true, vatAmount: true }, orderBy: { sortOrder: "asc" } },
    },
  });
  const vat = computeVat(
    invoice.lineItems.map((li) => ({ amount: Number(li.lineTotal), vatRate: Number(li.vatRate) })),
    discountAmount ?? Number(invoice.discountAmount),
    invoice.vatInclusive,
  );
  for (const [i, li] of invoice.lineItems.entries()) {
    if (Number(li.vatAmount) !== vat.lineVat[i]) {
      await tx.invoiceLineItem.update({ where: { id: li.id }, data: { vatAmount: vat.lineVat[i] } });
    }
  }
  const owed = Math.round((vat.totalAmount - Number(invoice.amountPaid) - Number(invoice.creditedAmount)) * 1000) / 1000;
  return tx.invoice.update({
    where: { id: invoiceId },
    data: {
      subtotal: vat.subtotal, discountAmount: vat.discountAmount, taxAmount: vat.taxAmount,
      totalAmount: vat.totalAmount, balanceDue: Math.max(0, owed),
    },
  });
}
