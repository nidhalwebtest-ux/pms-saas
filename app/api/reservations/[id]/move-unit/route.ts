import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { forbiddenIfNo } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { getActor } from "@/lib/current-user";
import { calculateNights, roundOMR, countCalendarMonths } from "@/lib/reservation-engine";
import { billUnitMove, loadMovePricing } from "@/lib/move-billing";
import { computeVat, NO_RATES, ratesOf, taxTotals } from "@/lib/vat";
import { loadUnitVat } from "@/lib/vat-server";

type PricingOption = "charge_difference" | "complimentary" | "apply_new_rate" | "keep_original_rate";

interface MoveUnitBody {
  fromUnitId: string;
  toUnitId: string;
  moveDate: string;
  reason: string;
  notes?: string;
  pricingOption: PricingOption;
  /** User-entered custom rate for the new unit (overrides DB price and fromUnit rate) */
  customRate?: number;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const __denied = await forbiddenIfNo("reservations", "CREATE");
  if (__denied) return __denied;
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  let body: MoveUnitBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { fromUnitId, toUnitId, moveDate: moveDateStr, reason, notes, pricingOption, customRate } = body;

  if (!fromUnitId || !toUnitId || !moveDateStr || !reason || !pricingOption) {
    return NextResponse.json(
      { error: "fromUnitId, toUnitId, moveDate, reason, and pricingOption are required" },
      { status: 400 },
    );
  }

  // Load reservation
  const r = await prisma.reservation.findUnique({
    where: { id },
    include: {
      tenant: { select: { organizationId: true, firstName: true, lastName: true } },
      reservationUnits: {
        // isMovedOut: { not: true } matches both false AND null (legacy records)
        where: { isMovedOut: { not: true } },
      },
    },
  });

  if (!r || r.tenant.organizationId !== actor.organizationId) {
    return NextResponse.json({ error: "Reservation not found" }, { status: 404 });
  }

  if (r.status !== "CHECKED_IN") {
    return NextResponse.json(
      { error: "Unit moves are only allowed for checked-in reservations" },
      { status: 409 },
    );
  }

  // Find the active ReservationUnit for fromUnitId
  const fromRU = r.reservationUnits.find((ru) => ru.unitId === fromUnitId);
  if (!fromRU) {
    return NextResponse.json({ error: "From unit not found in this reservation" }, { status: 404 });
  }

  const moveDate = new Date(moveDateStr);
  moveDate.setHours(0, 0, 0, 0);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const reservationEnd = new Date(r.endDate);
  reservationEnd.setHours(0, 0, 0, 0);

  // Validate: moveDate >= today and moveDate < reservation.endDate
  if (moveDate < today) {
    return NextResponse.json({ error: "Move date cannot be in the past" }, { status: 400 });
  }
  if (moveDate >= reservationEnd) {
    return NextResponse.json(
      { error: "Move date must be before the reservation end date" },
      { status: 400 },
    );
  }

  // periodEnd for the remaining stay
  const periodEnd = fromRU.effectiveCheckOut
    ? new Date(fromRU.effectiveCheckOut)
    : new Date(r.endDate);
  periodEnd.setHours(0, 0, 0, 0);

  // Re-check toUnit availability from moveDate to periodEnd
  const conflict = await prisma.reservation.findFirst({
    where: {
      id: { not: id },
      status: { in: ["PENDING", "CONFIRMED", "CHECKED_IN"] },
      OR: [
        {
          unitId: toUnitId,
          startDate: { lt: periodEnd },
          endDate: { gt: moveDate },
        },
        {
          reservationUnits: {
            some: {
              unitId: toUnitId,
              isMovedOut: { not: true },
            },
          },
          startDate: { lt: periodEnd },
          endDate: { gt: moveDate },
        },
      ],
    },
  });

  if (conflict) {
    return NextResponse.json(
      { error: "The destination unit is not available for the requested period" },
      { status: 409 },
    );
  }

  const isMonthlyReservation = fromRU.rateType.toLowerCase() === "monthly";
  const pricing = await loadMovePricing(r, fromRU, moveDate);

  // Complimentary / keep-rate moves cost what the rest of the stay already did.
  // Otherwise the new unit's own price applies, unless a rate was typed in.
  const keepsRate = pricingOption === "complimentary" || pricingOption === "keep_original_rate";
  const custom = !keepsRate && customRate !== undefined && customRate > 0;
  const next = keepsRate ? pricing.same() : custom ? pricing.at(customRate) : await pricing.market(toUnitId);
  const rateSource = keepsRate || custom ? "manual_override" : "default_price";

  // Get toUnit name for activity log
  const toUnit = await prisma.unit.findFirst({
    where: { id: toUnitId, isActive: true, property: { organizationId: actor.organizationId! } },
    select: { id: true, name: true, propertyId: true },
  });
  if (!toUnit) {
    return NextResponse.json({ error: "Destination unit not found" }, { status: 404 });
  }

  const fromUnit = await prisma.unit.findUnique({
    where: { id: fromUnitId },
    select: { id: true, name: true },
  });
  if (!fromUnit) {
    return NextResponse.json({ error: "Source unit not found" }, { status: 404 });
  }


  let newGrandTotal = 0;
  let billing = { billed: 0, invoiceNumber: null as string | null, notCredited: 0 };

  // A booking made without VAT stays without it; otherwise the new building's rule
  // applies. The same goes for the fees.
  const booked = r.reservationUnits.map(ratesOf);
  const bookedWithVat  = booked.some((x) => x.vatRate > 0);
  const bookedWithFees = booked.some((x) => x.serviceRate > 0 || x.tourismRate > 0);
  const toRates = { ...NO_RATES };
  if (bookedWithVat || bookedWithFees) {
    const now = (await loadUnitVat(actor.organizationId!, [toUnitId], isMonthlyReservation ? "monthly" : "daily")).ratesOf(toUnitId);
    if (bookedWithVat) toRates.vatRate = now.vatRate;
    if (bookedWithFees) { toRates.serviceRate = now.serviceRate; toRates.tourismRate = now.tourismRate; }
  }

  await prisma.$transaction(
    async (tx) => {
      const moveReason = reason + (notes ? ` — ${notes}` : "");

      // a. Mark old RU as moved out. For monthly the `nights` column carries
      // the months stayed on the old unit; the RU.subtotal is monthlyRate ×
      // monthsStayed and was computed above.
      await tx.reservationUnit.update({
        where: { id: fromRU.id },
        data: {
          isMovedOut: true,
          effectiveCheckOut: moveDate,
          moveReason,
          moveDate,
          nights: isMonthlyReservation
            ? countCalendarMonths(fromRU.effectiveCheckIn ?? r.startDate, moveDate)
            : pricing.keptSegments!.reduce((s, x) => s + x.nights, 0),
          subtotal: pricing.kept,
          // The booked breakdown covers the whole stay, so it no longer applies as is.
          pricingSegments: pricing.keptSegments ? (pricing.keptSegments as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        },
      });

      // b. Create new RU for the destination unit
      const newRU = await tx.reservationUnit.create({
        data: {
          reservationId: id,
          unitId: toUnitId,
          rateType: fromRU.rateType,
          rateAmount: next.rate,
          rateSource,
          nights: isMonthlyReservation ? Math.max(1, countCalendarMonths(moveDate, periodEnd)) : calculateNights(moveDate, periodEnd),
          subtotal: next.subtotal,
          ...(next.segments ? { pricingSegments: next.segments as unknown as Prisma.InputJsonValue } : {}),
          effectiveCheckOut: fromRU.effectiveCheckOut,
          ...toRates,
          effectiveCheckIn: moveDate,
        },
      });

      // c. Set movedToUnitId on old RU
      await tx.reservationUnit.update({
        where: { id: fromRU.id },
        data: { movedToUnitId: newRU.id },
      });

      // d. Recalculate reservation totals
      // Sum all non-moved-out RU subtotals (which now includes the updated old RU and new RU)
      const allRUs = await tx.reservationUnit.findMany({
        where: { reservationId: id },
        select: { subtotal: true, vatRate: true, serviceRate: true, tourismRate: true, isMovedOut: true },
      });

      // Include all RUs (moved-out ones contribute their partial stay costs)
      const newTotalAmount = roundOMR(
        allRUs.reduce((s, ru) => s + Number(ru.subtotal), 0),
      );
      const vat = computeVat(
        allRUs.map((ru) => ({ amount: Number(ru.subtotal), ...ratesOf(ru) })),
        Number(r.discountAmount), r,
      );
      newGrandTotal = vat.totalAmount;
      const totalNights = calculateNights(new Date(r.startDate), new Date(r.endDate));

      await tx.reservation.update({
        where: { id },
        data: {
          totalAmount: newTotalAmount,
          ...taxTotals(vat),
          grandTotal: newGrandTotal,
          totalNights,
        },
      });

      billing = await billUnitMove(tx, {
        organizationId: actor.organizationId!, userId: actor.id, reservation: r,
        from: { unitId: fromUnitId, name: fromUnit.name }, to: { unitId: toUnitId, name: toUnit.name, propertyId: toUnit.propertyId },
        pricing, newRate: next.rate, newSubtotal: next.subtotal, rates: toRates,
      });

      // e. Flip unit statuses for any move whose effective date is today or
      // earlier. Future-dated moves still wait — but a backdated or same-day
      // move needs to free the old unit and occupy the new one immediately.
      // Also clear the legacy reservation.unitId pointer if it still points
      // at the unit being moved out so the units list and unit-detail pages
      // (which derive their badge from `unit.reservations`) attribute the
      // active stay to the new unit instead of the old one.
      if (moveDate.getTime() <= today.getTime()) {
        await tx.unit.update({
          where: { id: fromUnitId },
          data: { status: "AVAILABLE" },
        });
        await tx.unit.update({
          where: { id: toUnitId },
          data: { status: "OCCUPIED" },
        });
        if (r.unitId === fromUnitId) {
          await tx.reservation.update({
            where: { id },
            data:  { unitId: toUnitId },
          });
        }
      }

      // f. Create activity log
      await tx.reservationActivity.create({
        data: {
          reservationId: id,
          organizationId: actor.organizationId!,
          action: "UNIT_MOVED",
          description: `Guest moved from Unit ${fromUnit.name} to Unit ${toUnit.name} on ${moveDate.toISOString().slice(0, 10)}. Reason: ${reason}. Pricing: ${pricingOption.replace(/_/g, " ")}.${billing.invoiceNumber ? ` Difference of ${billing.billed.toFixed(3)} OMR billed on ${billing.invoiceNumber}.` : ""}`,
          performedById: actor.id,
          metadata: {
            fromUnitId,
            fromUnitName: fromUnit.name,
            toUnitId,
            toUnitName: toUnit.name,
            moveDate: moveDate.toISOString(),
            reason,
            notes: notes ?? null,
            pricingOption,
            newGrandTotal,
            ...billing,
          },
        },
      });
    },
    { isolationLevel: "Serializable" },
  );

  return NextResponse.json({
    success: true,
    fromUnit: fromUnit.name,
    toUnit: toUnit.name,
    moveDate: moveDate.toISOString(),
    newGrandTotal,
    ...billing,
  });
}
