import { notFound, redirect } from "next/navigation";
import { assertView } from "@/lib/access";
import { isPdfDocument } from "@/lib/id-documents";
import Link from "next/link";
import Image from "next/image";
import {
  PencilSquareIcon,
  BanknotesIcon,
  PhoneIcon,
  IdentificationIcon,
  MapPinIcon,
  ExclamationTriangleIcon,
  BuildingOfficeIcon,
  ArrowLeftIcon,
  ListBulletIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import {
  Alert,
  Badge,
  getTenantClassBadge,
} from "@/components/ui";
import { findMatchesFor } from "@/lib/tenant-duplicates";
import { canMergeTenants, loadDuplicateData } from "@/lib/tenant-duplicates-server";
import { tenantDisplayName } from "@/lib/tenant-display";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getSelectedPropertyId } from "@/lib/selected-property";
import { getEffectivePropertyIds } from "@/lib/property-scope";
import { getTranslations, getLocale } from "next-intl/server";
import { format } from "date-fns";
import { ar, enGB } from "date-fns/locale";
import TenantLedger from "./TenantLedger";
import TenantTabs from "./TenantTabs";
import TransactionsPanel from "@/components/dashboard/transactions/TransactionsPanel";
import type { TransactionData } from "@/components/dashboard/transactions/TransactionSections";
import { getDisplayStatus, type StoredStatus } from "@/lib/reservation-status";

// ── Helpers ───────────────────────────────────────────────────────────────────

function InfoRow({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div className="py-2 sm:grid sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm font-medium text-gray-500">{label}</dt>
      <dd className="mt-1 text-sm text-gray-900 sm:col-span-2 sm:mt-0">{value}</dd>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function TenantProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab = "overview" } = await searchParams;

  const t         = await getTranslations("tenants.detail");
  const tFields   = await getTranslations("tenants.detail.fields");
  const tUpload   = await getTranslations("tenants.form.upload");
  const tSections = await getTranslations("tenants.detail.sections");
  const tKpi      = await getTranslations("tenants.detail.kpi");
  const tTabs     = await getTranslations("tenants.detail.tabs");
  const tGen      = await getTranslations("tenants.detail.gender");
  const tCls      = await getTranslations("tenants.classifications");
  const tTypes    = await getTranslations("tenants.types");
  const tSrc      = await getTranslations("tenants.sources");
  const tIdTypes  = await getTranslations("tenants.idTypes");
  const tPay      = await getTranslations("tenants.paymentMethods");
  const locale    = await getLocale();
  const dfLocale  = locale === "ar" ? ar : enGB;
  const fmtDate   = (d: Date | string) => format(new Date(d), "dd/MM/yyyy", { locale: dfLocale });
  const fmtMonY   = (d: Date | string) => format(new Date(d), "MMM yyyy", { locale: dfLocale });
  const tryT = (fn: (k: never) => string, key: string | null | undefined) => {
    if (!key) return null;
    try { return fn(key as never); } catch { return key; }
  };

  // assertView already resolves+caches the session and guarantees an org.
  const access = await assertView("tenants");
  const orgId = access.organizationId;

  // Scope everything on this page to the globally-selected building (property
  // view). null = "All buildings" → no scoping. Reservations have no propertyId,
  // so they're scoped via their unit(s); invoices by propertyId; payments via
  // their reservation.
  const propIds = await getEffectivePropertyIds(await getSelectedPropertyId());
  const resScope: Prisma.ReservationWhereInput = propIds
    ? {
        OR: [
          { unit: { propertyId: { in: propIds } } },
          { reservationUnits: { some: { unit: { propertyId: { in: propIds } } } } },
        ],
      }
    : {};
  const invoiceScope: Prisma.InvoiceWhereInput = propIds ? { propertyId: { in: propIds } } : {};
  const paymentScope: Prisma.PaymentWhereInput = propIds ? { reservation: resScope } : {};

  const tenant = await prisma.tenant.findUnique({
    where: { id },
    include: {
      reservations: {
        where: resScope,
        include: {
          unit: { include: { property: { select: { name: true } } } },
          reservationUnits: { include: { unit: { select: { name: true } } } },
        },
        orderBy: { startDate: "desc" },
        take: 50,
      },
      payments: {
        where: paymentScope,
        include: { reservation: { select: { id: true, reservationNumber: true } } },
        orderBy: { date: "desc" },
        take: 50,
      },
    },
  });

  if (!tenant || tenant.organizationId !== orgId) {
    return notFound();
  }
  // Old links to a merged record lead to the one that was kept.
  if (tenant.mergedIntoId) redirect(`/dashboard/tenants/${tenant.mergedIntoId}`);

  const tDup = await getTranslations("tenants.duplicates");
  const [dupData, merges] = await Promise.all([
    loadDuplicateData(orgId),
    prisma.tenantMerge.findMany({
      where: { keptTenantId: id, organizationId: orgId },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, mergedTenantId: true, mergedById: true },
    }),
  ]);
  const dupById = new Map(dupData.tenants.map((d) => [d.id, d]));
  const duplicates = findMatchesFor(tenant, dupData.tenants, dupData.dismissed)
    .filter((m) => m.warn)
    .map((m) => ({ ...m, name: tenantDisplayName(dupById.get(m.id)!) }));
  const [mergedTenants, mergedByUsers] = merges.length
    ? await Promise.all([
        prisma.tenant.findMany({
          where: { id: { in: merges.map((m) => m.mergedTenantId) }, organizationId: orgId },
          select: { id: true, firstName: true, lastName: true, tenantType: true, corporateName: true },
        }),
        prisma.user.findMany({
          where: { id: { in: merges.flatMap((m) => m.mergedById ?? []) }, organizationId: orgId },
          select: { id: true, firstName: true, lastName: true },
        }),
      ])
    : [[], []];

  const canEditTenant = access.canEdit("tenants");

  // Invoices + transaction counts for the shared TransactionsPanel.
  const [tenantInvoices, resCount, invCount, payCount, staysCount] = await Promise.all([
    prisma.invoice.findMany({
      where:   { tenantId: id, status: { not: "VOID" }, ...invoiceScope },
      orderBy: { issueDate: "desc" },
      take: 50,
    }),
    prisma.reservation.count({ where: { tenantId: id, ...resScope } }),
    prisma.invoice.count({ where: { tenantId: id, status: { not: "VOID" }, ...invoiceScope } }),
    prisma.payment.count({ where: { tenantId: id, ...paymentScope } }),
    // Actual stays = reservations that reached check-in (in-house or completed).
    prisma.reservation.count({ where: { tenantId: id, status: { in: ["CHECKED_IN", "COMPLETED"] }, ...resScope } }),
  ]);

  // The current in-house stay (for the header link).
  const currentRes = tenant.reservations.find((r) => r.status === "CHECKED_IN") ?? null;

  // Tenant balance = total charged on non-cancelled invoices − total paid (net
  // of refunds). Allowed to go negative so customer credits (overpayments not
  // yet applied to a future invoice) display as e.g. "-10.000 OMR".
  const [chargedAgg, paidAgg] = await Promise.all([
    prisma.invoice.aggregate({
      // DRAFT excluded — un-issued, posts no revenue.
      where:  { tenantId: id, status: { notIn: ["CANCELLED", "VOID", "DRAFT"] }, ...invoiceScope },
      _sum:   { totalAmount: true },
    }),
    prisma.payment.aggregate({
      where:  { tenantId: id, isRefund: false, ...paymentScope },
      _sum:   { amount: true },
    }),
  ]);
  const refundsAgg = await prisma.payment.aggregate({
    where:  { tenantId: id, isRefund: true, ...paymentScope },
    _sum:   { amount: true },
  });
  // Return credit notes reduce what the tenant owes (credit-note model) — must be
  // subtracted from the balance, exactly like the Financial Ledger does.
  const creditedAgg = await prisma.return.aggregate({
    where:  { tenantId: id, status: "active", ...(propIds ? { reservation: resScope } : {}) },
    _sum:   { returnAmount: true },
  });
  const totalCharged  = Number(chargedAgg._sum.totalAmount ?? 0);
  const totalPaid     = Number(paidAgg._sum.amount ?? 0);
  const totalRefunded = Number(refundsAgg._sum.amount ?? 0);
  const totalCredited = Number(creditedAgg._sum.returnAmount ?? 0);
  const openBalance   = Math.round((totalCharged - totalCredited - totalPaid + totalRefunded) * 1000) / 1000;
  // Live "Total Spent" = net amount actually paid (refunds excluded). Replaces
  // the stale denormalized Tenant.totalSpent column which was never populated.
  const totalSpentLive = Math.max(0, Math.round((totalPaid - totalRefunded) * 1000) / 1000);

  const isIdExpired = tenant.idExpiryDate && new Date(tenant.idExpiryDate) < new Date();

  // Serialized transaction data for the shared panel (Reservations/Invoices/Payments).
  const txnData: TransactionData = {
    currency: "OMR",
    counts: { reservations: resCount, invoices: invCount, payments: payCount },
    reservations: tenant.reservations.map((r) => ({
      id: r.id,
      reservationNumber: r.reservationNumber,
      status: r.status,
      displayStatus: getDisplayStatus(r.status as StoredStatus, r.startDate, r.endDate).label,
      startDate: r.startDate.toISOString(),
      endDate: r.endDate.toISOString(),
      unitLabel:
        r.reservationUnits.map((ru) => ru.unit.name).join(", ") || r.unit?.name || null,
      grandTotal: Number(r.grandTotal ?? 0),
    })),
    invoices: tenantInvoices.map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      status: i.status,
      dueDate: i.dueDate.toISOString(),
      issueDate: i.issueDate?.toISOString() ?? null,
      totalAmount: Number(i.totalAmount),
      amountPaid: Number(i.amountPaid),
      balanceDue: Number(i.balanceDue),
      reservationId: i.reservationId,
    })),
    payments: tenant.payments.map((p) => ({
      id: p.id,
      amount: Number(p.amount),
      method: p.method,
      date: p.date.toISOString(),
      reference: p.reference,
      isRefund: p.isRefund,
      reservationId: p.reservationId,
      reservationNumber: p.reservation?.reservationNumber ?? null,
    })),
  };

  return (
    <div className="max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8">

      {/* Back nav */}
      <div className="mb-4">
        <Link href="/dashboard/tenants" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
          <ArrowLeftIcon className="h-4 w-4 rtl:rotate-180" /> {t("back")}
        </Link>
      </div>

      {/* ── Header ── */}
      <div className="md:flex md:items-start md:justify-between mb-6 border-b border-gray-200 pb-6">
        <div className="flex items-center gap-4">
          <div className="h-16 w-16 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
            <span className="text-xl font-bold text-blue-700">
              {tenant.firstName[0]}{tenant.lastName[0]}
            </span>
          </div>
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl font-bold text-gray-900">
                {tenant.firstName} {tenant.lastName}
              </h1>
              {tenant.classification === "vip" && (
                <Badge {...getTenantClassBadge("vip")} size="md">
                  {tCls("vipFull")}
                </Badge>
              )}
              {tenant.classification === "blacklisted" && (
                <Badge {...getTenantClassBadge("blacklisted")} size="md">
                  {tCls("blacklisted")}
                </Badge>
              )}
              {!tenant.isActive && (
                <Badge tone="neutral" appearance="subtle" size="md">
                  {t("inactive")}
                </Badge>
              )}
            </div>
            {tenant.fullNameArabic && (
              <p className="text-lg text-gray-500 mt-0.5" dir="rtl">{tenant.fullNameArabic}</p>
            )}
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500">
              <span>
                {tryT(tTypes, tenant.tenantType) ?? "—"}
              </span>
              <span>•</span>
              <span>{t("since", { date: fmtMonY(tenant.createdAt) })}</span>
              {tenant.nationality && (
                <>
                  <span>•</span>
                  <span>{tenant.nationality}</span>
                </>
              )}
            </div>
            {/* Tags */}
            {tenant.tags && tenant.tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {tenant.tags.map((tag) => (
                  <span key={tag} className="inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Action buttons */}
        <div className="mt-4 flex flex-wrap gap-2 md:mt-0 flex-shrink-0">
          <Link
            href="/dashboard/tenants"
            className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-inset ring-gray-300 hover:bg-gray-50"
          >
            <ListBulletIcon className="h-4 w-4 text-gray-400" />
            {t("tenantsList")}
          </Link>
          {canEditTenant && (
          <Link
            href={`/dashboard/tenants/${id}/edit`}
            className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-inset ring-gray-300 hover:bg-gray-50"
          >
            <PencilSquareIcon className="h-4 w-4 text-gray-400" />
            {t("editProfile")}
          </Link>
          )}
          <Link
            href={`/dashboard/reservations/new?tenantId=${id}`}
            className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-inset ring-gray-300 hover:bg-gray-50"
          >
            <PlusIcon className="h-4 w-4 text-gray-400" />
            {t("newReservation")}
          </Link>
          <Link
            href={`/dashboard/payments/new?tenantId=${id}`}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-500"
          >
            <BanknotesIcon className="h-4 w-4 text-blue-100" />
            {t("acceptPayment")}
          </Link>
        </div>
      </div>

      {/* Blacklisted warning */}
      {tenant.classification === "blacklisted" && (
        <div className="mb-6 flex items-start gap-3 rounded-lg bg-red-50 border border-red-200 px-4 py-3">
          <ExclamationTriangleIcon className="h-5 w-5 text-red-600 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-red-800">{t("blacklistTitle")}</p>
            {tenant.internalNotes && (
              <p className="text-sm text-red-700 mt-0.5">{tenant.internalNotes}</p>
            )}
          </div>
        </div>
      )}

      {/* Possible duplicates */}
      {duplicates.length > 0 && (
        <Alert
          className="mb-6"
          variant="warning"
          title={tDup("warning.title")}
          description={
            <ul className="mt-1 space-y-1">
              {duplicates.slice(0, 5).map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-x-2">
                  <Link href={`/dashboard/tenants/${d.id}`} className="font-semibold underline">{d.name}</Link>
                  <span>{tDup("sameValues", { values: d.reasons.map((r) => tDup(`reasons.${r}`)).join(tDup("separator")) })}</span>
                  {canMergeTenants(access) && (
                    <Link href={`/dashboard/tenants/duplicates?a=${id}&b=${d.id}`} className="font-semibold text-blue-700 hover:underline">
                      {tDup("review")}
                    </Link>
                  )}
                </li>
              ))}
              {duplicates.length > 5 && (
                <li>
                  <Link href="/dashboard/tenants/duplicates" className="underline">
                    {tDup("warning.more", { count: duplicates.length - 5 })}
                  </Link>
                </li>
              )}
            </ul>
          }
        />
      )}

      {/* ── Tabs (client-side: switching does not re-run the server page) ── */}
      <TenantTabs
        initialTab={tab === "ledger" ? "ledger" : "overview"}
        labels={{ overview: tTabs("overview"), ledger: tTabs("ledger") }}
        ledger={
          <TenantLedger
            tenantId={id}
            tenantName={`${tenant.firstName} ${tenant.lastName}`}
          />
        }
        overview={
        <>

      {/* ── KPI Row ── */}
      {currentRes && (
        <Link
          href={`/dashboard/reservations/${currentRes.id}`}
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50/70 px-4 py-3 transition-colors hover:bg-green-50"
        >
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-green-800">
            <span className="h-2 w-2 rounded-full bg-green-500" />
            {t("currentlyStaying")}
            {currentRes.reservationNumber ? <span className="font-normal text-green-700 ltr-numbers">· {currentRes.reservationNumber}</span> : null}
          </span>
          <span className="text-sm font-medium text-green-700">{t("viewReservation")} →</span>
        </Link>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
        <div className={`bg-white rounded-lg shadow-sm p-4 border-s-4 ${
          openBalance > 0 ? "border-red-400"
          : openBalance < 0 ? "border-blue-400"
          : "border-green-400"
        }`}>
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">{tKpi("openBalance")}</p>
          <p className={`text-xl font-bold mt-1 ltr-numbers ${
            openBalance > 0 ? "text-red-600"
            : openBalance < 0 ? "text-blue-700"
            : "text-green-700"
          }`}>
            {openBalance.toFixed(3)} OMR
          </p>
        </div>
        <div className="bg-white rounded-lg shadow-sm p-4 border-s-4 border-blue-400">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">{tKpi("totalStays")}</p>
          <p className="text-xl font-bold text-gray-900 mt-1 ltr-numbers">{staysCount}</p>
        </div>
        <div className="bg-white rounded-lg shadow-sm p-4 border-s-4 border-purple-400">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">{tKpi("totalSpent")}</p>
          <p className="text-xl font-bold text-gray-900 mt-1 ltr-numbers">{totalSpentLive.toFixed(3)} OMR</p>
        </div>
        <div className="bg-white rounded-lg shadow-sm p-4 border-s-4 border-gray-300">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">{tKpi("source")}</p>
          <p className="text-sm font-semibold text-gray-900 mt-1">{tryT(tSrc, tenant.source) ?? "—"}</p>
        </div>
      </div>

      {/* ── Main grid ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        {/* LEFT: Info cards */}
        <div className="lg:col-span-1 space-y-4">

          {/* Contact */}
          <div className="bg-white shadow-sm rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
              <PhoneIcon className="h-4 w-4 text-gray-400" />
              <h3 className="text-sm font-semibold text-gray-700">{tSections("contact")}</h3>
            </div>
            <dl className="px-4 divide-y divide-gray-100">
              <InfoRow label={tFields("phone")} value={tenant.phone} />
              <InfoRow label={tFields("secondary")} value={tenant.phoneSecondary} />
              <InfoRow label={tFields("whatsapp")} value={tenant.whatsappNumber} />
              <InfoRow label={tFields("email")} value={tenant.email} />
            </dl>
          </div>

          {/* Identification */}
          <div className="bg-white shadow-sm rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
              <IdentificationIcon className="h-4 w-4 text-gray-400" />
              <h3 className="text-sm font-semibold text-gray-700">{tSections("identification")}</h3>
            </div>
            <dl className="px-4 divide-y divide-gray-100">
              <InfoRow label={tFields("idType")} value={tryT(tIdTypes, tenant.idType)} />
              <InfoRow label={tFields("idNumber")} value={tenant.idNumber} />
              {tenant.idExpiryDate && (
                <div className="py-2 sm:grid sm:grid-cols-3 sm:gap-4">
                  <dt className="text-sm font-medium text-gray-500">{tFields("expiry")}</dt>
                  <dd className={`mt-1 text-sm sm:col-span-2 sm:mt-0 flex items-center gap-1.5 ${isIdExpired ? "text-red-600 font-medium" : "text-gray-900"}`}>
                    <span className="ltr-numbers">{fmtDate(tenant.idExpiryDate)}</span>
                    {isIdExpired && <ExclamationTriangleIcon className="h-4 w-4 text-red-500" />}
                  </dd>
                </div>
              )}
              <InfoRow label={tFields("gender")} value={tenant.gender ? (tenant.gender === "M" ? tGen("male") : tenant.gender === "F" ? tGen("female") : tenant.gender) : null} />
              <InfoRow label={tFields("dateOfBirth")} value={tenant.dateOfBirth ? fmtDate(tenant.dateOfBirth) : null} />
            </dl>
            {/* ID document photos */}
            {(tenant.idDocumentFront || tenant.idDocumentBack) && (
              <div className="px-4 py-3 border-t border-gray-100 flex gap-3">
                {[
                  { src: tenant.idDocumentFront, label: tUpload("front") },
                  { src: tenant.idDocumentBack, label: tUpload("back") },
                ].map(({ src, label }) => src && (
                  <a key={label} href={src} target="_blank" rel="noopener noreferrer"
                    className="text-xs font-medium text-blue-600 hover:underline">
                    {isPdfDocument(src) ? label : (
                      // Served through a permission-checked link, which the image optimizer can't open.
                      <Image src={src} alt={label} width={80} height={50} unoptimized className="rounded object-cover ring-1 ring-gray-200" />
                    )}
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Address */}
          {(tenant.country || tenant.city || tenant.addressLine) && (
            <div className="bg-white shadow-sm rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
                <MapPinIcon className="h-4 w-4 text-gray-400" />
                <h3 className="text-sm font-semibold text-gray-700">{tSections("address")}</h3>
              </div>
              <dl className="px-4 divide-y divide-gray-100">
                <InfoRow label={tFields("country")} value={tenant.country} />
                <InfoRow label={tFields("city")} value={tenant.city} />
                <InfoRow label={tFields("address")} value={tenant.addressLine} />
              </dl>
            </div>
          )}

          {/* Emergency Contact */}
          {(tenant.emergencyContactName || tenant.emergencyContactPhone) && (
            <div className="bg-white shadow-sm rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
                <ExclamationTriangleIcon className="h-4 w-4 text-gray-400" />
                <h3 className="text-sm font-semibold text-gray-700">{tSections("emergency")}</h3>
              </div>
              <dl className="px-4 divide-y divide-gray-100">
                <InfoRow label={tFields("name")} value={tenant.emergencyContactName} />
                <InfoRow label={tFields("phone")} value={tenant.emergencyContactPhone} />
                <InfoRow label={tFields("relation")} value={tenant.emergencyContactRelation} />
              </dl>
            </div>
          )}

          {/* Corporate */}
          {(tenant.tenantType === "corporate" || tenant.tenantType === "government") && tenant.corporateName && (
            <div className="bg-white shadow-sm rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
                <BuildingOfficeIcon className="h-4 w-4 text-gray-400" />
                <h3 className="text-sm font-semibold text-gray-700">{tSections("organisation")}</h3>
              </div>
              <dl className="px-4 divide-y divide-gray-100">
                <InfoRow label={tFields("company")} value={tenant.corporateName} />
                <InfoRow label={tFields("contact")} value={tenant.corporateContact} />
              </dl>
            </div>
          )}

          {/* Preferences */}
          {(tenant.preferredFloor || tenant.preferredUnitType || tenant.preferredPaymentMethod || tenant.specialRequests) && (
            <div className="bg-white shadow-sm rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-100 bg-gray-50">
                <h3 className="text-sm font-semibold text-gray-700">{tSections("preferences")}</h3>
              </div>
              <dl className="px-4 divide-y divide-gray-100">
                <InfoRow label={tFields("floor")} value={tenant.preferredFloor} />
                <InfoRow label={tFields("unitType")} value={tenant.preferredUnitType} />
                <InfoRow label={tFields("payment")} value={tryT(tPay, tenant.preferredPaymentMethod)} />
                <InfoRow label={tFields("requests")} value={tenant.specialRequests} />
              </dl>
            </div>
          )}

          {/* Internal notes */}
          {tenant.internalNotes && tenant.classification !== "blacklisted" && (
            <div className="bg-amber-50 rounded-lg p-4 border border-amber-200">
              <p className="text-xs font-semibold text-amber-700 uppercase mb-1">{tSections("internalNotes")}</p>
              <p className="text-sm text-amber-900 whitespace-pre-wrap">{tenant.internalNotes}</p>
            </div>
          )}

          {/* Merge history */}
          {merges.length > 0 && (
            <div className="bg-white shadow-sm rounded-lg p-4">
              <p className="text-xs font-semibold text-gray-500 uppercase mb-1">{tDup("history.title")}</p>
              <ul className="space-y-1 text-sm text-gray-700">
                {merges.map((m) => {
                  const other = mergedTenants.find((x) => x.id === m.mergedTenantId);
                  const by = mergedByUsers.find((u) => u.id === m.mergedById);
                  return (
                    <li key={m.id}>
                      {tDup("history.line", {
                        name: other ? tenantDisplayName(other) : "—",
                        date: fmtDate(m.createdAt),
                        user: [by?.firstName, by?.lastName].filter(Boolean).join(" ") || "—",
                      })}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* RIGHT: Transactions (Reservations · Invoices · Payments) */}
        <div className="lg:col-span-2">
          <TransactionsPanel data={txnData} />
        </div>
      </div>

        </>
        }
      />

    </div>
  );
}
