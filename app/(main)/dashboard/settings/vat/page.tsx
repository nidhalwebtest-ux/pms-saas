import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ReceiptPercentIcon } from "@heroicons/react/24/outline";
import { prisma } from "@/lib/prisma";
import { getAuthUser } from "@/lib/current-user";
import VatSettingsForm from "./VatSettingsForm";

export default async function VatSettingsPage() {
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
      vatEnabled: true, vatNumber: true, vatRate: true, vatPricesInclude: true,
      properties: {
        where:   { isArchived: false },
        orderBy: { name: "asc" },
        select:  { id: true, name: true, vatOnDaily: true, vatOnMonthly: true },
      },
    },
  });
  if (!org) redirect("/onboarding");

  const t = await getTranslations("settings.vat");

  return (
    <div className="mx-auto max-w-3xl py-8 space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-blue-100 rounded-lg">
          <ReceiptPercentIcon className="h-6 w-6 text-blue-700" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("title")}</h1>
          <p className="text-sm text-gray-500">{t("subtitle")}</p>
        </div>
      </div>

      <VatSettingsForm
        settings={{
          enabled:       org.vatEnabled,
          number:        org.vatNumber ?? "",
          rate:          String(Number(org.vatRate)),
          pricesInclude: org.vatPricesInclude,
          buildings:     org.properties,
        }}
      />
    </div>
  );
}
