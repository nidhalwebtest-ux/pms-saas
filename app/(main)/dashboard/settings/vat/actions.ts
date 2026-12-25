"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasAccess } from "@/lib/access";
import { getOrgId } from "@/lib/current-user";

export interface VatSettingsInput {
  enabled: boolean;
  number: string;
  rate: string;
  pricesInclude: boolean;
  buildings: { id: string; vatOnDaily: boolean; vatOnMonthly: boolean }[];
}

export type SaveVatSettingsResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "numberRequired" | "rateInvalid" | "generic" };

export async function updateVatSettings(input: VatSettingsInput): Promise<SaveVatSettingsResult> {
  const organizationId = await getOrgId();
  if (!organizationId || !(await hasAccess("settingsPayments", "EDIT"))) {
    return { ok: false, error: "unauthorized" };
  }

  const enabled   = input.enabled === true;
  const vatNumber = String(input.number ?? "").trim().slice(0, 40) || null;
  const rateText  = String(input.rate ?? "").trim();
  const vatRate   = Number(rateText);
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(rateText) || vatRate <= 0 || vatRate > 100) {
    return { ok: false, error: "rateInvalid" };
  }
  // A tax invoice must carry the seller's VAT number.
  if (enabled && !vatNumber) return { ok: false, error: "numberRequired" };

  try {
    await prisma.$transaction([
      prisma.organization.update({
        where: { id: organizationId },
        data:  { vatEnabled: enabled, vatNumber, vatRate, vatPricesInclude: input.pricesInclude === true },
      }),
      // organizationId in the filter: ids from another company match nothing.
      ...(Array.isArray(input.buildings) ? input.buildings : []).map((b) =>
        prisma.property.updateMany({
          where: { id: String(b.id), organizationId },
          data:  { vatOnDaily: b.vatOnDaily === true, vatOnMonthly: b.vatOnMonthly === true },
        }),
      ),
    ]);
  } catch (err) {
    console.error("[updateVatSettings]", err);
    return { ok: false, error: "generic" };
  }

  revalidatePath("/dashboard", "layout");
  return { ok: true };
}
