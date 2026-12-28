import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeftIcon, PencilSquareIcon } from "@heroicons/react/24/outline";
import { Badge } from "@/components/ui";
import { prisma } from "@/lib/prisma";
import { assertView } from "@/lib/access";
import { getSessionAccessibleProperties } from "@/lib/property-scope";
import { COMMISSION_SELECT, loadBrokerBalances, NO_BALANCE, reservationCommission } from "@/lib/commission-server";
import BrokerPayouts from "./BrokerPayouts";

export default async function BrokerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await assertView("brokers");
  const organizationId = access.organizationId;
  const broker = await prisma.broker.findFirst({ where: { id, organizationId } });
  if (!broker) notFound();

  const accessible = await getSessionAccessibleProperties();
  const [t, tc, locale, balances, bookings, payouts, properties] = await Promise.all([
    getTranslations("brokers"),
    getTranslations("commission"),
    getLocale(),
    loadBrokerBalances(organizationId, id),
    prisma.reservation.findMany({
      where: { organizationId, brokerId: id },
      orderBy: { startDate: "desc" },
      take: 200,
      select: {
        ...COMMISSION_SELECT, id: true, reservationNumber: true, startDate: true, endDate: true,
        tenant: { select: { firstName: true, lastName: true } },
      },
    }),
    prisma.brokerPayout.findMany({ where: { organizationId, brokerId: id }, orderBy: { date: "desc" }, take: 200 }),
    prisma.property.findMany({
      where: { organizationId, isArchived: false, isActive: true, ...(accessible ? { id: { in: accessible } } : {}) },
      orderBy: { name: "asc" }, select: { id: true, name: true },
    }),
  ]);
  const balance = balances.get(id) ?? NO_BALANCE;
  const day = (d: Date) => d.toLocaleDateString(locale === "ar" ? "ar" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const terms = (type: string, value: number) => (type === "FIXED" ? t("fixedTerms", { amount: value.toFixed(3) }) : `${value}%`);
  const contact = [
    ["phone", broker.phone], ["email", broker.email], ["bankAccountName", broker.bankAccountName],
    ["bankName", broker.bankName], ["accountNumber", broker.accountNumber], ["notes", broker.notes],
  ].filter(([, v]) => v) as [string, string][];

  return (
    <div className="max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8 space-y-6">
      <Link href="/dashboard/brokers" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
        <ArrowLeftIcon className="h-4 w-4 rtl:rotate-180" /> {t("title")}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {broker.name}
            {!broker.isActive && <Badge tone="neutral" appearance="subtle" size="md" className="ms-3">{t("inactive")}</Badge>}
          </h1>
          {broker.nameAr && <p className="text-lg text-gray-500" dir="rtl">{broker.nameAr}</p>}
          <p className="mt-1 text-sm text-gray-500">{t("defaultTerms", { terms: terms(broker.commissionType, Number(broker.commissionValue)) })}</p>
        </div>
        {access.canEdit("brokers") && (
          <Link href={`/dashboard/brokers/${id}/edit`} className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-inset ring-gray-300 hover:bg-gray-50">
            <PencilSquareIcon className="h-4 w-4 text-gray-400" />{t("edit")}
          </Link>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {(["balance", "payable", "paid", "upcoming"] as const).map((k) => (
          <div key={k} className={`bg-white rounded-lg shadow-sm p-4 border-s-4 ${k === "balance" ? "border-orange-400" : "border-blue-200"}`}>
            <p className="text-xs font-medium text-gray-500">{t(`cols.${k}`)}</p>
            <p className="text-xl font-bold text-gray-900 mt-1 ltr-numbers">{balance[k].toFixed(3)} OMR</p>
            <p className="mt-1 text-xs text-gray-400">{k === "balance" && balance.balance < 0 ? t("overpaid") : t(`hints.${k}`)}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <BrokerPayouts
            brokerId={id}
            balance={balance.balance}
            properties={properties}
            canPay={access.canEdit("brokers")}
            canCancel={access.canDelete("brokers")}
            payouts={payouts.map((p) => ({
              id: p.id, amount: Number(p.amount), date: day(p.date), method: p.method,
              reference: p.reference, notes: p.notes, cancelled: !!p.cancelledAt,
            }))}
          />

          <section className="bg-white shadow-sm rounded-lg overflow-hidden">
            <h2 className="px-4 py-3 border-b border-gray-100 bg-gray-50 text-sm font-semibold text-gray-700">{t("bookings.title")}</h2>
            {bookings.length === 0 ? (
              <p className="p-6 text-center text-sm text-gray-500">{t("bookings.empty")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="text-xs text-gray-500">
                    <tr>
                      <th className="px-4 py-2 text-start font-medium">{t("bookings.booking")}</th>
                      <th className="px-4 py-2 text-start font-medium">{t("bookings.dates")}</th>
                      <th className="px-4 py-2 text-end font-medium">{t("bookings.basis")}</th>
                      <th className="px-4 py-2 text-end font-medium">{t("bookings.commission")}</th>
                      <th className="px-4 py-2 text-end font-medium">{t("bookings.status")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {bookings.map((r) => {
                      const c = reservationCommission(r);
                      const state = ["CANCELLED", "NO_SHOW"].includes(r.status) ? "none" : c.brokerOwed >= c.broker ? "payable" : "upcoming";
                      const basis = c.dues.reduce((s, d) => s + Math.round(d.basis * 1000), 0) / 1000;
                      return (
                        <tr key={r.id}>
                          <td className="px-4 py-2">
                            <Link href={`/dashboard/reservations/${r.id}`} className="font-medium text-blue-700 hover:underline ltr-numbers">{r.reservationNumber ?? r.id.slice(0, 8)}</Link>
                            <div className="text-xs text-gray-500">{r.tenant.firstName} {r.tenant.lastName}</div>
                          </td>
                          <td className="px-4 py-2 text-gray-600 whitespace-nowrap">{day(r.startDate)} – {day(r.endDate)}</td>
                          <td className="px-4 py-2 text-end ltr-numbers">{state === "none" ? "—" : basis.toFixed(3)}</td>
                          <td className="px-4 py-2 text-end">
                            <span className="font-medium ltr-numbers">{(state === "none" ? 0 : c.broker).toFixed(3)}</span>
                            <div className="text-xs text-gray-400">{terms(c.terms.brokerType, c.terms.brokerValue)}</div>
                            {c.plan !== "CHECKOUT" && <div className="text-xs text-gray-400">{tc(`plans.${c.plan}`)}</div>}
                            {state === "upcoming" && c.brokerOwed > 0 && <div className="text-xs text-gray-500">{tc("owedSoFar", { owed: c.brokerOwed.toFixed(3), total: c.broker.toFixed(3) })}</div>}
                          </td>
                          <td className="px-4 py-2 text-end">
                            <Badge size="sm" appearance="subtle" tone={state === "payable" ? "success" : state === "upcoming" ? "warning" : "neutral"}>{t(`bookings.state.${state}`)}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <section className="bg-white shadow-sm rounded-lg overflow-hidden self-start">
          <h2 className="px-4 py-3 border-b border-gray-100 bg-gray-50 text-sm font-semibold text-gray-700">{t("form.details")}</h2>
          <dl className="px-4 divide-y divide-gray-100">
            {contact.length === 0 && <p className="py-4 text-sm text-gray-500">—</p>}
            {contact.map(([k, v]) => (
              <div key={k} className="py-2">
                <dt className="text-xs text-gray-500">{t(`form.${k}`)}</dt>
                <dd className="text-sm text-gray-900 whitespace-pre-wrap" dir="auto">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}
