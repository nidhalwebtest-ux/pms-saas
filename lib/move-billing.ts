import type { Prisma } from "@prisma/client";
import { collapseToSegments, roundOMR } from "@/lib/reservation-engine";
import { getUnitPriceForRange } from "@/lib/pricing";
import { loadUnitPrices } from "@/lib/unit-prices";
import { buildBillingCyclePeriods, nextInvoiceNumber, toDay } from "@/lib/invoice-engine";
import { recalcInvoiceTotals } from "@/lib/vat-server";
import { computeVat, taxTotals, type LineRates } from "@/lib/vat";
import { cycleRentFrom, flatSegments, splitDailyAtMove, sumSegments, type MoveSegment } from "@/lib/unit-move";

const iso = (d: Date) => toDay(d).toISOString().slice(0, 10);

export type MovePricing = Awaited<ReturnType<typeof loadMovePricing>>;

/** What is left of the stay on the unit being left, and how to price another unit for it. */
export async function loadMovePricing(
  reservation: { startDate: Date; endDate: Date },
  from: {
    rateType: string; rateAmount: unknown; subtotal: unknown; pricingSegments: unknown;
    effectiveCheckIn: Date | null; effectiveCheckOut: Date | null;
  },
  moveDate: Date,
) {
  const end = from.effectiveCheckOut ?? reservation.endDate;
  const monthly = from.rateType.toLowerCase() === "monthly";
  const rate = roundOMR(Number(from.rateAmount));
  const move = toDay(moveDate);

  if (monthly) {
    const cycles = buildBillingCyclePeriods(reservation.startDate, end).filter((c) => c.periodEnd >= move);
    const rentAt = (r: number) => roundOMR(cycles.reduce((s, c) => s + cycleRentFrom(r, c, move), 0));
    const remaining = rentAt(rate);
    return {
      monthly, rate, cycles, move, remaining,
      kept: Math.max(0, roundOMR(Number(from.subtotal) - remaining)),
      keptSegments: null as MoveSegment[] | null,
      at: (r: number) => ({ rate: roundOMR(r), subtotal: rentAt(r), segments: null as MoveSegment[] | null }),
      same: () => ({ rate, subtotal: remaining, segments: null as MoveSegment[] | null }),
      async market(unitId: string) {
        // Same source as a new monthly booking: the unit's default monthly rate.
        const def = (await loadUnitPrices(unitId)).find((p) => p.isActive && p.priceType === "DEFAULT");
        return { ...this.at(Number(def?.monthlyRate) || rate), priceName: def?.name ?? null };
      },
    };
  }

  const { before, after } = splitDailyAtMove({
    from: iso(from.effectiveCheckIn ?? reservation.startDate), to: iso(end),
    subtotal: Number(from.subtotal),
    segments: Array.isArray(from.pricingSegments) ? (from.pricingSegments as Partial<MoveSegment>[]) : null,
  }, iso(moveDate));
  const nights = after.reduce((s, x) => s + x.nights, 0);
  const remaining = sumSegments(after);
  return {
    monthly, rate, cycles: [], move, remaining,
    kept: sumSegments(before),
    keptSegments: before as MoveSegment[] | null,
    at: (r: number) => {
      const segments = flatSegments(iso(moveDate), nights, r, "manual_override");
      return { rate: roundOMR(r), subtotal: sumSegments(segments), segments: segments as MoveSegment[] | null };
    },
    same: () => ({ rate, subtotal: remaining, segments: after as MoveSegment[] | null }),
    async market(unitId: string) {
      const price = await getUnitPriceForRange(unitId, moveDate, end);
      if (price.totalAmount <= 0 || price.nights !== nights) return { ...this.same(), priceName: null };
      const segments: MoveSegment[] = collapseToSegments(price.dailyBreakdown).map((s) => ({
        startDate: s.startDate, endDate: s.endDate, nights: s.nights, rateAmount: s.ratePerNight,
        rateSource: s.priceType === "SEASONAL" ? "seasonal_price" : "default_price",
        seasonalPriceName: s.priceName, subtotal: s.subtotal,
      }));
      return {
        rate: roundOMR(price.totalAmount / nights), subtotal: sumSegments(segments),
        segments: segments as MoveSegment[] | null, priceName: segments[0]?.seasonalPriceName ?? null,
      };
    },
  };
}

/**
 * Bring a reservation's invoices in line with a unit move.
 *
 * - DRAFT invoices are not issued yet, so the old unit's remaining rent on them is
 *   replaced by the new unit's.
 * - Issued invoices never change: a higher price is billed on one ADDITIONAL
 *   invoice. A lower price is not credited automatically.
 * - Periods with no invoice yet are left for normal invoice generation.
 */
export async function billUnitMove(tx: Prisma.TransactionClient, p: {
  organizationId: string; userId: string;
  reservation: { id: string; tenantId: string; vatInclusive: boolean; vatOnFees: boolean; endDate: Date };
  from: { unitId: string; name: string }; to: { unitId: string; name: string; propertyId: string };
  pricing: MovePricing; newRate: number; newSubtotal: number; rates: LineRates;
}): Promise<{ billed: number; invoiceNumber: string | null; notCredited: number }> {
  const { pricing, from, to, rates, reservation: r } = p;
  const invoices = await tx.invoice.findMany({
    where: { reservationId: r.id, organizationId: p.organizationId, status: { notIn: ["CANCELLED", "VOID"] } },
    include: { lineItems: { orderBy: { sortOrder: "desc" } } },
  });
  const nothing = { billed: 0, invoiceNumber: null, notCredited: 0 };
  if (invoices.length === 0) return nothing;

  const day = pricing.move.toISOString().slice(0, 10);
  const lineBase = {
    organizationId: p.organizationId, category: "ROOM_CHARGE" as const, unitId: to.unitId, ...rates,
    rateType: pricing.monthly ? ("MONTHLY" as const) : ("DAILY" as const), rateSource: "MANUAL_OVERRIDE" as const,
  };

  /** Swap `oldAmt` of the old unit's rent for `newAmt` of the new unit's on a draft. */
  const swapOnDraft = async (inv: (typeof invoices)[number], oldAmt: number, newAmt: number, until: string) => {
    const lines = inv.lineItems.filter((l) => l.unitId === from.unitId && l.category === "ROOM_CHARGE");
    let left = roundOMR(oldAmt);
    if (roundOMR(lines.reduce((s, l) => s + Number(l.lineTotal), 0)) < left) return false;
    for (const l of lines) {
      if (left <= 0) break;
      const rest = roundOMR(Number(l.lineTotal) - left);
      if (rest <= 0) {
        left = roundOMR(left - Number(l.lineTotal));
        await tx.invoiceLineItem.delete({ where: { id: l.id } });
      } else {
        left = 0;
        await tx.invoiceLineItem.update({
          where: { id: l.id },
          data: { quantity: 1, unitPrice: rest, lineTotal: rest, description: `${l.description} (until ${day})` },
        });
      }
    }
    if (newAmt > 0) {
      await tx.invoiceLineItem.create({
        data: {
          ...lineBase, invoiceId: inv.id, quantity: 1, unitPrice: newAmt, lineTotal: newAmt,
          description: `${to.name} — moved from ${from.name} (${until})`,
          sortOrder: Math.max(-1, ...inv.lineItems.map((l) => l.sortOrder)) + 1,
        },
      });
    }
    await recalcInvoiceTotals(tx, inv.id);
    return true;
  };

  let extra = 0;
  let extraEnd = toDay(r.endDate);
  if (pricing.monthly) {
    for (const c of pricing.cycles) {
      const oldAmt = cycleRentFrom(pricing.rate, c, pricing.move);
      const newAmt = cycleRentFrom(p.newRate, c, pricing.move);
      const own = invoices.find((i) => i.invoiceType === "MONTHLY" && i.monthNumber === c.monthNumber);
      const start = c.periodStart > pricing.move ? c.periodStart.toISOString().slice(0, 10) : day;
      if (own?.status === "DRAFT" && await swapOnDraft(own, oldAmt, newAmt, `${start} – ${c.periodEnd.toISOString().slice(0, 10)}`)) continue;
      // Months added by an extension are billed together on an ADDITIONAL invoice.
      const billed = own ?? invoices.find((i) =>
        i.invoiceType === "ADDITIONAL" && toDay(i.periodStart) <= c.periodStart && toDay(i.periodEnd) > c.periodStart
        && i.lineItems.some((l) => l.unitId === from.unitId && l.category === "ROOM_CHARGE"));
      if (!billed) continue;
      extra = roundOMR(extra + newAmt - oldAmt);
      extraEnd = c.periodEnd;
    }
  } else {
    const draft = invoices.find((i) => i.invoiceType === "SHORT_TERM" && i.status === "DRAFT");
    if (!draft || !(await swapOnDraft(draft, pricing.remaining, p.newSubtotal, `${day} – ${iso(r.endDate)}`)))
      extra = roundOMR(p.newSubtotal - pricing.remaining);
  }
  if (extra <= 0) return { ...nothing, notCredited: roundOMR(-extra) };

  const vat = computeVat([{ amount: extra, ...rates }], 0, r);
  const now = new Date();
  const invoiceNumber = await nextInvoiceNumber(p.organizationId, tx);
  await tx.invoice.create({
    data: {
      organizationId: p.organizationId, invoiceNumber, reservationId: r.id, tenantId: r.tenantId, propertyId: to.propertyId,
      periodStart: pricing.move, periodEnd: extraEnd, invoiceType: "ADDITIONAL",
      subtotal: vat.subtotal, discountAmount: 0, ...taxTotals(vat), vatInclusive: r.vatInclusive, vatOnFees: r.vatOnFees,
      totalAmount: vat.totalAmount, amountPaid: 0, balanceDue: vat.totalAmount,
      status: "PENDING", issueDate: now, dueDate: pricing.move > now ? pricing.move : now,
      createdById: p.userId, notes: `Unit move: ${from.name} to ${to.name}`,
      lineItems: {
        create: {
          ...lineBase, quantity: 1, unitPrice: extra, lineTotal: extra, ...vat.lines[0], sortOrder: 0,
          description: `${to.name} — price difference after moving from ${from.name} (${day} – ${iso(extraEnd)})`,
        },
      },
    },
  });
  return { billed: vat.totalAmount, invoiceNumber, notCredited: 0 };
}
