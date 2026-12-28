import { prisma } from "@/lib/prisma";
import { invoiceLineRevenue, lineRevenue } from "@/lib/vat";
import { monthBuckets } from "./vat-summary";

/**
 * Tourism fee & service charge — what was charged to guests each month: the
 * tourism fee owed to the Ministry (paid quarterly) and the service charge owed
 * to staff.
 *
 *   sales         = price the fees were calculated on (after discount, before VAT)
 *   serviceCharge = Σ Invoice.serviceCharge
 *   tourismFee    = Σ Invoice.tourismFee
 *
 * Issued invoices by issue date; active returns are taken off in the month they
 * were made, like the VAT Summary.
 */

const DAY = 86_400_000;
const toDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface FeeTotals { sales: number; serviceCharge: number; tourismFee: number; invoiceCount: number }
export interface TourismFeesReport { buckets: (FeeTotals & { start: string })[]; totals: FeeTotals }

const LINE = { lineTotal: true, vatAmount: true, serviceAmount: true, tourismAmount: true, serviceRate: true, tourismRate: true } as const;
const carriesFee = (l: { serviceRate: unknown; tourismRate: unknown }) => Number(l.serviceRate) > 0 || Number(l.tourismRate) > 0;

export async function getTourismFees(params: {
  orgId: string; from: Date; to: Date; propertyId?: string;
}): Promise<TourismFeesReport> {
  const { orgId, from, to, propertyId } = params;
  const range = { gte: new Date(toDay(from)), lt: new Date(toDay(to) + DAY) };
  const charged = { OR: [{ serviceCharge: { gt: 0 } }, { tourismFee: { gt: 0 } }] };

  const [invoices, returns] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        organizationId: orgId, status: { notIn: ["DRAFT", "CANCELLED", "VOID"] }, issueDate: range, ...charged,
        ...(propertyId ? { propertyId } : {}),
      },
      select: {
        issueDate: true, discountAmount: true, vatInclusive: true, serviceCharge: true, tourismFee: true,
        lineItems: { select: LINE, orderBy: { sortOrder: "asc" } },
      },
    }),
    prisma.return.findMany({
      where: {
        organizationId: orgId, status: "active", createdAt: range, ...charged,
        ...(propertyId ? { invoice: { propertyId } } : {}),
      },
      select: {
        createdAt: true, serviceCharge: true, tourismFee: true,
        reservation: { select: { vatInclusive: true } }, lineItems: { select: LINE },
      },
    }),
  ]);

  const buckets = monthBuckets(range.gte.getTime(), range.lt.getTime()).map((b) => ({
    ...b, sales: 0, serviceCharge: 0, tourismFee: 0, invoiceCount: 0,
  }));
  const add = (date: Date, sales: number, row: { serviceCharge: unknown; tourismFee: unknown }, sign: 1 | -1) => {
    const b = buckets.find((x) => date.getTime() >= x.startMs && date.getTime() < x.endMs);
    if (!b) return;
    b.sales = r3(b.sales + sign * sales);
    b.serviceCharge = r3(b.serviceCharge + sign * Number(row.serviceCharge));
    b.tourismFee = r3(b.tourismFee + sign * Number(row.tourismFee));
    if (sign === 1) b.invoiceCount++;
  };

  for (const inv of invoices) {
    const revenue = invoiceLineRevenue(inv);
    add(inv.issueDate, r3(revenue.reduce((s, x, i) => s + (carriesFee(inv.lineItems[i]) ? x : 0), 0)), inv, 1);
  }
  for (const ret of returns) {
    const lines = ret.lineItems.filter(carriesFee);
    const lineFees = lines.reduce((s, l) => s + Number(l.serviceAmount) + Number(l.tourismAmount), 0);
    const sales = lines.reduce((s, l) => s + lineRevenue(l, ret.reservation.vatInclusive), 0);
    // Scale to the fees actually reversed (cancelled drafts never charged any).
    const share = lineFees > 0 ? (Number(ret.serviceCharge) + Number(ret.tourismFee)) / lineFees : 0;
    add(ret.createdAt, r3(sales * share), ret, -1);
  }

  const sum = (k: keyof FeeTotals) => r3(buckets.reduce((s, b) => s + b[k], 0));
  return {
    buckets: buckets.map((b) => ({
      start: new Date(b.startMs).toISOString(),
      sales: b.sales, serviceCharge: b.serviceCharge, tourismFee: b.tourismFee, invoiceCount: b.invoiceCount,
    })),
    totals: { sales: sum("sales"), serviceCharge: sum("serviceCharge"), tourismFee: sum("tourismFee"), invoiceCount: sum("invoiceCount") },
  };
}
