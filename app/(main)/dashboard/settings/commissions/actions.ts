"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSessionAccess } from "@/lib/access";
import { BOOKING_SOURCES, BROKER_PAY_PLANS, parsePercent, type BrokerPayPlan } from "@/lib/commission";

export async function updateChannelRates(
  input: Record<string, string>,
): Promise<{ ok: true } | { ok: false; error: "unauthorized" | "rateInvalid" | "generic" }> {
  const access = await getSessionAccess();
  if (!access?.canEdit("settingsPayments")) return { ok: false, error: "unauthorized" };
  const { organizationId } = access;

  const rates = BOOKING_SOURCES.map((source) => ({ source, rate: parsePercent(String(input?.[source] ?? "").trim() || "0") }));
  if (rates.some((r) => r.rate === null)) return { ok: false, error: "rateInvalid" };

  try {
    await prisma.$transaction(rates.map(({ source, rate }) =>
      prisma.channelCommission.upsert({
        where: { organizationId_source: { organizationId, source } },
        create: { organizationId, source, rate: rate! },
        update: { rate: rate! },
      }),
    ));
  } catch (err) {
    console.error("[updateChannelRates]", err);
    return { ok: false, error: "generic" };
  }
  revalidatePath("/dashboard/settings/commissions");
  return { ok: true };
}

/** Default broker terms on monthly stays; existing bookings keep theirs. */
export async function updateBrokerMonthlyTerms(
  input: { plan: BrokerPayPlan; rate: string },
): Promise<{ ok: true } | { ok: false; error: "unauthorized" | "rateInvalid" | "generic" }> {
  const access = await getSessionAccess();
  if (!access?.canEdit("settingsPayments")) return { ok: false, error: "unauthorized" };

  const rate = parsePercent(input?.rate);
  if (rate === null) return { ok: false, error: "rateInvalid" };
  if (!BROKER_PAY_PLANS.includes(input.plan)) return { ok: false, error: "generic" };

  try {
    await prisma.organization.update({
      where: { id: access.organizationId }, data: { brokerMonthlyPlan: input.plan, brokerMonthlyRate: rate },
    });
  } catch (err) {
    console.error("[updateBrokerMonthlyTerms]", err);
    return { ok: false, error: "generic" };
  }
  revalidatePath("/dashboard/settings/commissions");
  return { ok: true };
}
