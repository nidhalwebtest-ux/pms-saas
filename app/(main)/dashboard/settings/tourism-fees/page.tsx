import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { GlobeAltIcon } from "@heroicons/react/24/outline";
import { prisma } from "@/lib/prisma";
import { getAuthUser } from "@/lib/current-user";
import TourismFeesForm from "./TourismFeesForm";

export default async function TourismFeesPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");

  const dbUser = await prisma.user.findUnique({
    where:  { id: user.id },
    select: { organizationId: true },
  });
  if (!dbUser?.organizationId) redirect("/onboarding");

  const org = await prisma.organization.findUnique({
    where:  { id: dbUser.organizationId },
    select: {
      serviceChargeEnabled: true, serviceChargeRate: true, tourismFeeEnabled: true, tourismFeeRate: true,
      vatEnabled: true, vatOnFees: true, vatPricesInclude: true,
      properties: {
        where:   { isArchived: false },
        orderBy: { name: "asc" },
        select:  { id: true, name: true, feesOnDaily: true, feesOnMonthly: true },
      },
    },
  });
  if (!org) redirect("/onboarding");

  const t = await getTranslations("settings.tourismFees");

  return (
    <div className="mx-auto max-w-3xl py-8 space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-blue-100 rounded-lg">
          <GlobeAltIcon className="h-6 w-6 text-blue-700" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("title")}</h1>
          <p className="text-sm text-gray-500">{t("subtitle")}</p>
        </div>
      </div>

      <TourismFeesForm
        vatEnabled={org.vatEnabled}
        settings={{
          serviceEnabled: org.serviceChargeEnabled,
          serviceRate:    String(Number(org.serviceChargeRate)),
          tourismEnabled: org.tourismFeeEnabled,
          tourismRate:    String(Number(org.tourismFeeRate)),
          vatOnFees:      org.vatOnFees,
          pricesInclude:  org.vatPricesInclude,
          buildings:      org.properties,
        }}
      />
    </div>
  );
}
