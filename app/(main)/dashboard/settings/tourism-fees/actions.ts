"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasAccess } from "@/lib/access";
import { getOrgId } from "@/lib/current-user";

export interface TourismFeesInput {
  serviceEnabled: boolean;
  serviceRate: string;
  tourismEnabled: boolean;
  tourismRate: string;
  vatOnFees: boolean;
  /** Shared with VAT settings: one booking can't mix the two ways of pricing. */
  pricesInclude: boolean;
  buildings: { id: string; feesOnDaily: boolean; feesOnMonthly: boolean }[];
}

export type SaveTourismFeesResult = { ok: true } | { ok: false; error: "unauthorized" | "rateInvalid" | "generic" };

function parseRate(raw: string): number | null {
  const text = String(raw ?? "").trim();
  const rate = Number(text);
  return /^\d{1,3}(\.\d{1,2})?$/.test(text) && rate > 0 && rate <= 100 ? rate : null;
}

export async function updateTourismFees(input: TourismFeesInput): Promise<SaveTourismFeesResult> {
  const organizationId = await getOrgId();
  if (!organizationId || !(await hasAccess("settingsPayments", "EDIT"))) {
    return { ok: false, error: "unauthorized" };
  }

  const serviceChargeRate = parseRate(input.serviceRate);
  const tourismFeeRate    = parseRate(input.tourismRate);
  if (serviceChargeRate === null || tourismFeeRate === null) return { ok: false, error: "rateInvalid" };

  try {
    await prisma.$transaction([
      prisma.organization.update({
        where: { id: organizationId },
        data:  {
          serviceChargeEnabled: input.serviceEnabled === true, serviceChargeRate,
          tourismFeeEnabled:    input.tourismEnabled === true, tourismFeeRate,
          vatOnFees: input.vatOnFees === true, vatPricesInclude: input.pricesInclude === true,
        },
      }),
      // organizationId in the filter: ids from another company match nothing.
      ...(Array.isArray(input.buildings) ? input.buildings : []).map((b) =>
        prisma.property.updateMany({
          where: { id: String(b.id), organizationId },
          data:  { feesOnDaily: b.feesOnDaily === true, feesOnMonthly: b.feesOnMonthly === true },
        }),
      ),
    ]);
  } catch (err) {
    console.error("[updateTourismFees]", err);
    return { ok: false, error: "generic" };
  }

  revalidatePath("/dashboard", "layout");
  return { ok: true };
}
