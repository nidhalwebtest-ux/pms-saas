"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckCircleIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { Alert, Badge, Button } from "@/components/ui";
import { DUPLICATE_REASONS, type DuplicateLevel, type DuplicateReason } from "@/lib/tenant-duplicates";
import { markNotDuplicate } from "./actions";
import MergeTenantsModal from "./MergeTenantsModal";

export interface PairTenant {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  idNumber: string | null;
  blacklisted: boolean;
  createdAt: string;
  reservations: number;
  invoices: number;
  payments: number;
}

export interface PairRow {
  key: string;
  a: PairTenant;
  b: PairTenant;
  reasons: DuplicateReason[];
  level: DuplicateLevel;
  /** Same name only, and the ID numbers are different. */
  idsDiffer: boolean;
}

const PAGE = 50;
const LEVEL_TONE = { high: "danger", medium: "warning", low: "neutral" } as const;

function TenantSummary({ tenant }: { tenant: PairTenant }) {
  const t = useTranslations("tenants.duplicates");
  return (
    <div className="min-w-0 flex-1 rounded-lg border border-gray-200 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/dashboard/tenants/${tenant.id}`} className="font-semibold text-gray-900 hover:text-blue-700 hover:underline break-words">
          {tenant.name}
        </Link>
        {tenant.blacklisted && <Badge tone="danger" size="sm">{t("blacklisted")}</Badge>}
      </div>
      <dl className="mt-1.5 space-y-0.5 text-sm text-gray-600">
        {([["phone", tenant.phone], ["idNumber", tenant.idNumber], ["email", tenant.email],
           ["added", tenant.createdAt.slice(0, 10).split("-").reverse().join("/")]] as const).map(([k, v]) => v && (
          <div key={k} className="flex gap-2">
            <dt className="shrink-0 text-gray-400">{t(`card.${k}`)}</dt>
            <dd className="min-w-0 break-all" dir="ltr">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-gray-500">
        {t("records", { reservations: tenant.reservations, invoices: tenant.invoices, payments: tenant.payments })}
      </p>
    </div>
  );
}

export default function DuplicatesView({
  pairs, canMerge, openPair,
}: {
  pairs: PairRow[];
  canMerge: boolean;
  openPair: [string, string] | null;
}) {
  const t = useTranslations("tenants.duplicates");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [reason, setReason] = useState<DuplicateReason | "all">("all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [active, setActive] = useState<PairRow | null>(null);

  // Arriving from a tenant's warning (?a=…&b=…) opens that pair. Done after mount
  // because a dialog can't be part of the server-rendered page.
  const [openA, openB] = openPair ?? [];
  useEffect(() => {
    if (!canMerge || !openA || !openB) return;
    setActive(pairs.find((p) => [p.a.id, p.b.id].includes(openA) && [p.a.id, p.b.id].includes(openB)) ?? null);
    // Only on arrival: refreshed data must not reopen a dialog the user closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openA, openB]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: pairs.length };
    for (const r of DUPLICATE_REASONS) c[r] = pairs.filter((p) => p.reasons.includes(r)).length;
    return c;
  }, [pairs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pairs.filter((p) =>
      (reason === "all" || p.reasons.includes(reason)) &&
      (!q || [p.a, p.b].some((x) => [x.name, x.phone, x.idNumber, x.email].some((v) => v?.toLowerCase().includes(q)))));
  }, [pairs, reason, search]);

  const dismiss = (p: PairRow) =>
    startTransition(async () => {
      const res = await markNotDuplicate(p.a.id, p.b.id);
      if (!res.ok) { toast.error(t(`errors.${res.error}`)); return; }
      toast.success(t("dismissed"));
      router.refresh();
    });

  if (pairs.length === 0) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white px-6 py-16 text-center">
        <CheckCircleIcon className="mx-auto h-10 w-10 text-green-500" />
        <p className="mt-3 font-semibold text-gray-900">{t("emptyTitle")}</p>
        <p className="mt-1 text-sm text-gray-500">{t("emptyBody")}</p>
      </div>
    );
  }

  return (
    <>
      {!canMerge && <Alert variant="info" description={t("managersOnly")} />}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(["all", ...DUPLICATE_REASONS] as const).map((r) => (
            <button key={r} type="button" aria-pressed={reason === r}
              onClick={() => { setReason(r); setLimit(PAGE); }}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                reason === r ? "border-blue-500 bg-blue-50 text-blue-700" : "border-gray-200 bg-white text-gray-600 hover:border-blue-200"}`}>
              {t(`reasons.${r}`)} <span className="ltr-numbers text-xs opacity-70">{counts[r]}</span>
            </button>
          ))}
        </div>
        <div className="relative sm:w-64">
          <MagnifyingGlassIcon className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input type="search" value={search} aria-label={t("search")} placeholder={t("search")}
            onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }}
            className="block w-full rounded-lg border border-gray-300 py-2 ps-9 pe-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20" />
        </div>
      </div>

      {filtered.length === 0 && (
        <p className="rounded-xl border border-gray-200 bg-white px-6 py-10 text-center text-sm text-gray-500">{t("noResults")}</p>
      )}

      <ul className="space-y-3">
        {filtered.slice(0, limit).map((p) => (
          <li key={p.key} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge tone={LEVEL_TONE[p.level]} size="sm">{t(`levels.${p.level}`)}</Badge>
              <span className="text-sm text-gray-600">
                {t("sameValues", { values: p.reasons.map((r) => t(`reasons.${r}`)).join(t("separator")) })}
              </span>
              {p.idsDiffer && <span className="text-sm text-amber-700">{t("idsDiffer")}</span>}
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <TenantSummary tenant={p.a} />
              <TenantSummary tenant={p.b} />
            </div>
            {canMerge && (
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button variant="secondary" disabled={isPending} onClick={() => dismiss(p)}>{t("notDuplicate")}</Button>
                <Button disabled={isPending} onClick={() => setActive(p)}>{t("review")}</Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {filtered.length > limit && (
        <div className="text-center">
          <Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)}>
            {t("showMore", { count: filtered.length - limit })}
          </Button>
        </div>
      )}

      {active && (
        <MergeTenantsModal
          key={active.key}
          pair={active}
          onClose={() => setActive(null)}
          onMerged={() => { setActive(null); router.replace("/dashboard/tenants/duplicates"); router.refresh(); }}
        />
      )}
    </>
  );
}
