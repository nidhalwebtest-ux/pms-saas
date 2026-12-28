import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ReceiptPercentIcon } from "@heroicons/react/24/outline";
import { prisma } from "@/lib/prisma";
import { getSessionAccess } from "@/lib/access";
import BrokerMonthlyForm from "./BrokerMonthlyForm";
import ChannelRatesForm from "./ChannelRatesForm";

export default async function CommissionSettingsPage() {
  const access = await getSessionAccess();
  if (!access) redirect("/login");
  const [t, rows, org] = await Promise.all([
    getTranslations("settings.commissions"),
    prisma.channelCommission.findMany({ where: { organizationId: access.organizationId }, select: { source: true, rate: true } }),
    prisma.organization.findUniqueOrThrow({ where: { id: access.organizationId }, select: { brokerMonthlyPlan: true, brokerMonthlyRate: true } }),
  ]);
  return (
    <div className="mx-auto max-w-3xl py-8 space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-blue-100 rounded-lg"><ReceiptPercentIcon className="h-6 w-6 text-blue-700" /></div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("title")}</h1>
          <p className="text-sm text-gray-500">{t("subtitle")}</p>
        </div>
      </div>
      <BrokerMonthlyForm plan={org.brokerMonthlyPlan} rate={String(Number(org.brokerMonthlyRate))} />
      <ChannelRatesForm rates={Object.fromEntries(rows.map((r) => [r.source, String(Number(r.rate))]))} />
      {access.canView("brokers") && (
        <p className="text-sm text-gray-500">{t("brokersHint")} <Link href="/dashboard/brokers" className="font-medium text-blue-700 hover:underline">{t("brokersLink")}</Link></p>
      )}
    </div>
  );
}
