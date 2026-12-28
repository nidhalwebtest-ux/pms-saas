import { prisma } from "@/lib/prisma";
import { lineRevenue } from "@/lib/vat";

/**
 * VAT Summary — output VAT (on sales) as a monthly tax-period register, for VAT
 * return filing. Based on issued invoices (status not DRAFT/CANCELLED/VOID) by
 * issueDate:
 *   vat          = Σ Invoice.taxAmount
 *   taxableSales = Σ (totalAmount − taxAmount)   (net of VAT, after discount;
 *                  tourism fee and service charge only when VAT is charged on them)
 *   gross        = Σ totalAmount
 * Bucketed by calendar month (VAT periods). Active returns
 * reverse their VAT in the month they were made. A return that only cancelled
 * unissued drafts posted nothing, so it is ignored.
 */

const DAY = 86_400_000;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const toDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

export interface VatBucket {
  key: string;          // ISO month start
  start: string;
  end: string;
  taxableSales: number;
  vat: number;
  gross: number;
  invoiceCount: number;
}
export interface VatReport {
  buckets: VatBucket[];
  kpis: {
    taxableSales: number;
    vat: number;
    gross: number;
    effectiveRate: number;   // vat / taxableSales
    invoiceCount: number;
  };
  rangeDays: number;
}

export function monthBuckets(fromMs: number, toExclusiveMs: number): { startMs: number; endMs: number }[] {
  const out: { startMs: number; endMs: number }[] = [];
  let cur = Date.UTC(new Date(fromMs).getUTCFullYear(), new Date(fromMs).getUTCMonth(), 1);
  while (cur < toExclusiveMs) {
    const d = new Date(cur);
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    out.push({ startMs: Math.max(cur, fromMs), endMs: Math.min(next, toExclusiveMs) });
    cur = next;
  }
  return out;
}

export async function getVatSummary(params: {
  orgId: string; from: Date; to: Date; propertyId?: string;
}): Promise<VatReport> {
  const { orgId, from, to, propertyId } = params;
  const fromMs = toDay(from);
  const toExclusiveMs = toDay(to) + DAY;
  const rangeDays = Math.max(1, Math.round((toExclusiveMs - fromMs) / DAY));
  const rangeFrom = new Date(fromMs);
  const rangeToExclusive = new Date(toExclusiveMs);
  const buckets = monthBuckets(fromMs, toExclusiveMs);
  const findBucket = (ms: number) => {
    const day = toDay(new Date(ms));
    for (let i = 0; i < buckets.length; i++) if (day >= buckets[i].startMs && day < buckets[i].endMs) return i;
    return -1;
  };

  const invoices = await prisma.invoice.findMany({
    where: {
      organizationId: orgId,
      status: { notIn: ["DRAFT", "CANCELLED", "VOID"] },
      issueDate: { gte: rangeFrom, lt: rangeToExclusive },
      ...(propertyId ? { propertyId } : {}),
    },
    select: { issueDate: true, totalAmount: true, taxAmount: true, serviceCharge: true, tourismFee: true, vatOnFees: true },
  });

  const returns = await prisma.return.findMany({
    where: {
      organizationId: orgId, status: "active", taxAmount: { gt: 0 },
      createdAt: { gte: rangeFrom, lt: rangeToExclusive },
      ...(propertyId ? { invoice: { propertyId } } : {}),
    },
    select: { createdAt: true, taxAmount: true, serviceCharge: true, tourismFee: true, reservation: { select: { vatInclusive: true, vatOnFees: true } }, lineItems: { select: { lineTotal: true, vatAmount: true, serviceAmount: true, tourismAmount: true, vatRate: true } } },
  });

  const taxable = new Array(buckets.length).fill(0);
  const vatArr = new Array(buckets.length).fill(0);
  const grossArr = new Array(buckets.length).fill(0);
  const counts = new Array(buckets.length).fill(0);

  for (const inv of invoices) {
    if (!inv.issueDate) continue;
    const bi = findBucket(inv.issueDate.getTime());
    if (bi < 0) continue;
    const gross = Number(inv.totalAmount);
    const vat = Number(inv.taxAmount);
    grossArr[bi] = r3(grossArr[bi] + gross);
    vatArr[bi] = r3(vatArr[bi] + vat);
    const fees = Number(inv.serviceCharge) + Number(inv.tourismFee);
    taxable[bi] = r3(taxable[bi] + (gross - vat - (inv.vatOnFees ? 0 : fees)));
    counts[bi]++;
  }

  for (const ret of returns) {
    const bi = findBucket(ret.createdAt.getTime());
    if (bi < 0) continue;
    const vat = Number(ret.taxAmount);
    const lineVat = ret.lineItems.reduce((s, li) => s + Number(li.vatAmount), 0);
    const lineNet = ret.lineItems.reduce((s, li) => s + lineRevenue(li, ret.reservation.vatInclusive), 0);
    // Scale to the VAT actually reversed (some cycles may have been unissued drafts).
    const net = lineVat > 0 ? r3(lineNet * (vat / lineVat)) : 0;
    vatArr[bi] = r3(vatArr[bi] - vat);
    const fees = Number(ret.serviceCharge) + Number(ret.tourismFee);
    taxable[bi] = r3(taxable[bi] - net - (ret.reservation.vatOnFees ? fees : 0));
    grossArr[bi] = r3(grossArr[bi] - net - fees - vat);
  }

  const bucketsOut: VatBucket[] = buckets.map((b, i) => ({
    key: new Date(b.startMs).toISOString(),
    start: new Date(b.startMs).toISOString(),
    end: new Date(b.endMs).toISOString(),
    taxableSales: r3(taxable[i]),
    vat: r3(vatArr[i]),
    gross: r3(grossArr[i]),
    invoiceCount: counts[i],
  }));

  const taxableSales = r3(bucketsOut.reduce((s, b) => s + b.taxableSales, 0));
  const vat = r3(bucketsOut.reduce((s, b) => s + b.vat, 0));
  const gross = r3(bucketsOut.reduce((s, b) => s + b.gross, 0));
  const invoiceCount = bucketsOut.reduce((s, b) => s + b.invoiceCount, 0);

  return {
    buckets: bucketsOut,
    kpis: {
      taxableSales, vat, gross,
      effectiveRate: taxableSales > 0 ? r3(vat / taxableSales) : 0,
      invoiceCount,
    },
    rangeDays,
  };
}
