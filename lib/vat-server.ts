import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import {
  accommodationRates, chargeRates, computeVat, NO_RATES, ratesOf, taxTotals,
  type LineRates, type PriceTerms, type VatOrgSettings,
} from "@/lib/vat";

/* DB side of VAT and tourism fees. All arithmetic lives in lib/vat.ts. */

type Db = Prisma.TransactionClient | typeof prisma;

export async function loadVatOrg(orgId: string, db: Db = prisma): Promise<VatOrgSettings> {
  const org = await db.organization.findUniqueOrThrow({
    where:  { id: orgId },
    select: {
      vatEnabled: true, vatRate: true, vatPricesInclude: true, vatOnFees: true,
      serviceChargeEnabled: true, serviceChargeRate: true, tourismFeeEnabled: true, tourismFeeRate: true,
    },
  });
  return {
    ...org,
    vatRate: Number(org.vatRate), serviceChargeRate: Number(org.serviceChargeRate), tourismFeeRate: Number(org.tourismFeeRate),
  };
}

/** Current VAT and fee terms for a set of units: what a new booking snapshots. */
export async function loadUnitVat(
  orgId: string,
  unitIds: string[],
  rateType: "daily" | "monthly",
  db: Db = prisma,
): Promise<{ terms: PriceTerms; ratesOf: (unitId: string) => LineRates }> {
  const org = await loadVatOrg(orgId, db);
  const terms = { vatInclusive: org.vatPricesInclude, vatOnFees: org.vatOnFees };
  if (!org.vatEnabled && !org.serviceChargeEnabled && !org.tourismFeeEnabled) return { terms, ratesOf: () => NO_RATES };
  const units = await db.unit.findMany({
    where:  { id: { in: unitIds }, property: { organizationId: orgId } },
    select: { id: true, property: { select: { vatOnDaily: true, vatOnMonthly: true, feesOnDaily: true, feesOnMonthly: true } } },
  });
  const rates = new Map(units.map((u) => [u.id, accommodationRates(org, u.property, rateType)]));
  return {
    terms,
    ratesOf: (unitId) => {
      const rate = rates.get(unitId);
      if (rate === undefined) throw new Error(`Unit ${unitId} not found for VAT.`);
      return rate;
    },
  };
}

/** Rates for a line added by hand: rent follows the invoice, other charges see chargeRates. */
export async function manualLineRates(orgId: string, invoiceId: string, category: string): Promise<LineRates> {
  const select = { vatRate: true, serviceRate: true, tourismRate: true } as const;
  if (category !== "ROOM_CHARGE") {
    const units = await prisma.reservationUnit.findMany({
      where: { isMovedOut: false, reservation: { invoices: { some: { id: invoiceId, organizationId: orgId } } } },
      select,
    });
    return chargeRates(await loadVatOrg(orgId), units, category);
  }
  const rent = await prisma.invoiceLineItem.findFirst({
    where:   { invoiceId, category: "ROOM_CHARGE" },
    orderBy: { sortOrder: "asc" },
    select,
  });
  return rent ? ratesOf(rent) : NO_RATES;
}

/**
 * Recompute an invoice's totals and per-line VAT and fees from its line items.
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
      discountAmount: true, amountPaid: true, creditedAmount: true, vatInclusive: true, vatOnFees: true,
      lineItems: {
        select: {
          id: true, lineTotal: true, vatRate: true, vatAmount: true,
          serviceRate: true, serviceAmount: true, tourismRate: true, tourismAmount: true,
        },
        orderBy: { sortOrder: "asc" },
      },
    },
  });
  const vat = computeVat(
    invoice.lineItems.map((li) => ({ amount: Number(li.lineTotal), ...ratesOf(li) })),
    discountAmount ?? Number(invoice.discountAmount),
    invoice,
  );
  for (const [i, li] of invoice.lineItems.entries()) {
    const now = vat.lines[i];
    if (Number(li.vatAmount) !== now.vatAmount || Number(li.serviceAmount) !== now.serviceAmount || Number(li.tourismAmount) !== now.tourismAmount) {
      await tx.invoiceLineItem.update({ where: { id: li.id }, data: now });
    }
  }
  const owed = Math.round((vat.totalAmount - Number(invoice.amountPaid) - Number(invoice.creditedAmount)) * 1000) / 1000;
  return tx.invoice.update({
    where: { id: invoiceId },
    data: {
      subtotal: vat.subtotal, discountAmount: vat.discountAmount, ...taxTotals(vat),
      totalAmount: vat.totalAmount, balanceDue: Math.max(0, owed),
    },
  });
}
