import Link from "next/link";
import { ArrowLeftIcon, DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import { getTranslations } from "next-intl/server";
import { assertView } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { tenantDisplayName } from "@/lib/tenant-display";
import { findDuplicatePairs } from "@/lib/tenant-duplicates";
import { canMergeTenants, loadDuplicateData } from "@/lib/tenant-duplicates-server";
import DuplicatesView, { type PairRow, type PairTenant } from "./DuplicatesView";

export default async function DuplicateTenantsPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; b?: string }>;
}) {
  const access = await assertView("tenants");
  const { a, b } = await searchParams;
  const t = await getTranslations("tenants.duplicates");

  const { tenants, dismissed } = await loadDuplicateData(access.organizationId);
  const pairs = findDuplicatePairs(tenants, dismissed);

  const ids = [...new Set(pairs.flatMap((p) => [p.aId, p.bId]))];
  const details = ids.length
    ? await prisma.tenant.findMany({
        where: { id: { in: ids }, organizationId: access.organizationId },
        select: {
          id: true, firstName: true, lastName: true, tenantType: true, corporateName: true,
          phone: true, email: true, idNumber: true, nationalId: true, createdAt: true, classification: true,
          _count: { select: { reservations: true, invoices: true, payments: true } },
        },
      })
    : [];
  const byId = new Map(details.map((d): [string, PairTenant] => [d.id, {
    id: d.id,
    name: tenantDisplayName(d),
    phone: d.phone,
    email: d.email,
    idNumber: d.idNumber || d.nationalId,
    blacklisted: d.classification === "blacklisted",
    createdAt: d.createdAt.toISOString(),
    reservations: d._count.reservations,
    invoices: d._count.invoices,
    payments: d._count.payments,
  }]));
  const rows = pairs.flatMap((p): PairRow[] => {
    const x = byId.get(p.aId), y = byId.get(p.bId);
    return x && y ? [{ key: `${p.aId}|${p.bId}`, a: x, b: y, reasons: p.reasons, level: p.level, idsDiffer: !p.warn }] : [];
  });

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8 space-y-4">
      <Link href="/dashboard/tenants" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
        <ArrowLeftIcon className="h-4 w-4 rtl:rotate-180" /> {t("back")}
      </Link>
      <div className="flex items-center gap-3">
        <div className="p-2 bg-amber-100 rounded-lg">
          <DocumentDuplicateIcon className="h-6 w-6 text-amber-700" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("title")}</h1>
          <p className="text-sm text-gray-500">{t("subtitle")}</p>
        </div>
      </div>
      <DuplicatesView pairs={rows} canMerge={canMergeTenants(access)} openPair={a && b ? [a, b] : null} />
    </div>
  );
}
