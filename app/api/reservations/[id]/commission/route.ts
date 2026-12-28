import { NextRequest, NextResponse } from "next/server";
import { getSessionAccess } from "@/lib/access";
import { getSessionAccessibleProperties } from "@/lib/property-scope";
import { prisma } from "@/lib/prisma";
import { CommissionInputError, resolveCommissionTerms } from "@/lib/commission-server";

/**
 * PATCH: change a booking's commission terms. Unlike the booking edit form this
 * works after invoicing and check-out, since commission never touches invoices.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await getSessionAccess();
  if (!access?.canEdit("reservations")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { organizationId, userId } = access;
  const { id } = await params;

  const accessible = await getSessionAccessibleProperties();
  const reservation = await prisma.reservation.findFirst({
    where: {
      id, organizationId,
      ...(accessible ? { OR: [
        { unit: { propertyId: { in: accessible } } },
        { reservationUnits: { some: { unit: { propertyId: { in: accessible } } } } },
      ] } : {}),
    },
    select: { source: true, rateType: true },
  });
  if (!reservation) return NextResponse.json({ error: "Not found." }, { status: 404 });

  try {
    const terms = await resolveCommissionTerms(organizationId, reservation.source, reservation.rateType, await req.json());
    const broker = terms.brokerCommissionType === "FIXED"
      ? `${terms.brokerCommissionValue.toFixed(3)} OMR` : `${terms.brokerCommissionValue}%`;
    await prisma.$transaction([
      prisma.reservation.update({ where: { id }, data: terms }),
      prisma.reservationActivity.create({
        data: {
          reservationId: id, organizationId, action: "NOTE_ADDED", performedById: userId,
          description: `Commission updated: channel ${terms.channelCommissionRate}%, broker ${terms.brokerId ? `${broker} (${terms.brokerPayPlan.toLowerCase().replace("_", " ")})` : "none"}.`,
          metadata: { commission: terms },
        },
      }),
    ]);
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof CommissionInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("[PATCH commission]", err);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
