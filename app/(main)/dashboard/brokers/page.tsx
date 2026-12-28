import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PlusIcon, UserGroupIcon } from "@heroicons/react/24/outline";
import { prisma } from "@/lib/prisma";
import { assertView } from "@/lib/access";
import { loadBrokerBalances, NO_BALANCE } from "@/lib/commission-server";
import BrokersView from "./BrokersView";

export default async function BrokersPage() {
  const access = await assertView("brokers");
  const organizationId = access.organizationId;
  const [t, brokers, balances] = await Promise.all([
    getTranslations("brokers"),
    prisma.broker.findMany({
      where: { organizationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, nameAr: true, phone: true, commissionType: true, commissionValue: true, isActive: true },
    }),
    loadBrokerBalances(organizationId),
  ]);

  return (
    <div className="mx-auto max-w-full px-4 sm:px-6 lg:px-8 py-8 space-y-4">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-blue-100 rounded-lg"><UserGroupIcon className="h-6 w-6 text-blue-700" /></div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t("title")}</h1>
            <p className="text-sm text-gray-500">{t("subtitle")}</p>
          </div>
        </div>
        {access.canCreate("brokers") && (
          <Link href="/dashboard/brokers/new" className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-500 transition-colors">
            <PlusIcon className="h-4 w-4" />{t("new")}
          </Link>
        )}
      </div>
      <BrokersView brokers={brokers.map((b) => ({
        ...b, commissionValue: Number(b.commissionValue), ...(balances.get(b.id) ?? NO_BALANCE),
      }))} />
    </div>
  );
}
