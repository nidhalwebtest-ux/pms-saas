import { NextResponse } from "next/server";
import { getSessionAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";

/** GET: default channel percents + active brokers, for the booking form and commission editor. */
export async function GET() {
  const access = await getSessionAccess();
  if (!access?.canCreate("reservations")) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const where = { organizationId: access.organizationId };
  const [channels, brokers, org] = await Promise.all([
    prisma.channelCommission.findMany({ where, select: { source: true, rate: true } }),
    prisma.broker.findMany({
      where: { ...where, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, nameAr: true, commissionType: true, commissionValue: true },
    }),
    prisma.organization.findUniqueOrThrow({
      where: { id: access.organizationId }, select: { brokerMonthlyPlan: true, brokerMonthlyRate: true },
    }),
  ]);
  return NextResponse.json({
    channelRates: Object.fromEntries(channels.map((c) => [c.source, Number(c.rate)])),
    monthly: { plan: org.brokerMonthlyPlan, rate: Number(org.brokerMonthlyRate) },
    brokers: brokers.map((b) => ({ ...b, commissionValue: Number(b.commissionValue) })),
  });
}
