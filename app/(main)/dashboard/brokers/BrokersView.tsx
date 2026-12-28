"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { SortingState } from "@tanstack/react-table";
import { Badge, DataTable, defineColumns, EmptyState, FilterBar } from "@/components/ui";

export interface BrokerRow {
  id: string; name: string; nameAr: string | null; phone: string | null;
  commissionType: "PERCENT" | "FIXED"; commissionValue: number; isActive: boolean;
  payable: number; upcoming: number; paid: number; balance: number; bookings: number;
}
type Tab = "active" | "owed" | "inactive" | "all";
const TABS: Tab[] = ["active", "owed", "inactive", "all"];
const inTab = (b: BrokerRow, tab: Tab) =>
  tab === "all" || (tab === "owed" ? b.balance > 0 : b.isActive === (tab === "active"));

export default function BrokersView({ brokers }: { brokers: BrokerRow[] }) {
  const t = useTranslations("brokers");
  const [sorting, setSorting] = useState<SortingState>([{ id: "balance", desc: true }]);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("active");

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return brokers.filter((b) => inTab(b, tab) &&
      (!q || [b.name, b.nameAr, b.phone].some((v) => v?.toLowerCase().includes(q))));
  }, [brokers, tab, search]);

  const columns = useMemo(() => {
    const c = defineColumns<BrokerRow>();
    const money = (id: "payable" | "upcoming" | "paid" | "balance", mobilePriority: number) =>
      c.custom<number>({
        id, header: t(`cols.${id}`), accessorFn: (r) => r[id],
        meta: { align: "end", numeric: true, mobile: "detail", mobilePriority, mobileLabel: t(`cols.${id}`) },
        cell: ({ row }) => (
          <span dir="ltr" className={`text-sm tabular-nums ${id === "balance" ? "font-semibold" : ""} ${id === "balance" && row.original.balance > 0 ? "text-orange-600" : "text-fg"}`}>
            {row.original[id].toFixed(3)}
          </span>
        ),
      });
    return [
      c.custom<string>({
        id: "name", header: t("cols.name"), accessorFn: (r) => r.name, sortingFn: "alphanumeric", meta: { mobile: "title" },
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <Link href={`/dashboard/brokers/${r.id}`} className="text-sm font-semibold text-fg hover:text-brand-600">{r.name}</Link>
            {!r.isActive && <Badge tone="neutral" appearance="subtle" size="sm" className="ms-2">{t("inactive")}</Badge>}
            {r.nameAr && <div className="text-xs text-fg-tertiary truncate" dir="rtl">{r.nameAr}</div>}
          </div>
        ),
      }),
      c.custom<number>({
        id: "terms", header: t("cols.terms"), accessorFn: (r) => r.commissionValue, enableSorting: false,
        meta: { mobile: "detail", mobilePriority: 2, mobileLabel: t("cols.terms") },
        cell: ({ row: { original: r } }) => (
          <span className="text-sm text-fg-secondary">
            {r.commissionType === "FIXED" ? t("fixedTerms", { amount: r.commissionValue.toFixed(3) }) : `${r.commissionValue}%`}
          </span>
        ),
      }),
      c.custom<number>({
        id: "bookings", header: t("cols.bookings"), accessorFn: (r) => r.bookings,
        meta: { align: "end", numeric: true, mobile: "detail", mobilePriority: 5, mobileLabel: t("cols.bookings") },
        cell: ({ row }) => <span className="text-sm tabular-nums">{row.original.bookings}</span>,
      }),
      money("upcoming", 6), money("payable", 4), money("paid", 3), money("balance", 1),
    ];
  }, [t]);

  return (
    <div className="space-y-3">
      <FilterBar
        search={{ value: search, onChange: setSearch, placeholder: t("searchPlaceholder") }}
        quickFilters={TABS.map((k) => ({ id: k, label: t(`tabs.${k}`), count: brokers.filter((b) => inTab(b, k)).length }))}
        activeQuickFilter={tab}
        onQuickFilterChange={(s) => setTab(s as Tab)}
      />
      <DataTable<BrokerRow>
        data={rows}
        columns={columns}
        mode="client"
        sorting={{ state: sorting, onChange: setSorting }}
        rowVariant={(r) => (r.isActive ? "default" : "inactive")}
        hasActiveFilters={tab !== "active" || !!search}
        emptyState={<EmptyState title={t("empty")} description={t("emptyDescription")} />}
        aria-label={t("title")}
      />
    </div>
  );
}
