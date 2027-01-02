"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { SortingState } from "@tanstack/react-table";
import {
  ArrowPathIcon, EyeIcon, KeyIcon, LinkIcon, NoSymbolIcon, PencilSquareIcon, PlayIcon, ShieldCheckIcon, UserPlusIcon, XMarkIcon,
} from "@heroicons/react/24/outline";
import {
  Badge, Button, DataTable, EmptyState, FilterBar, defineColumns, getUserRoleBadge, useConfirmDialog,
  type BadgeTone, type QuickFilter, type UserRoleKey,
} from "@/components/ui";
import { useCan } from "@/components/PermissionsProvider";
import type { TeamRow, TeamStatus } from "./page";
import { cancelInvitation, resendInvitation, setMemberActive, type TeamResult } from "./actions";
import NewEmployeeModal, { type InviteRole } from "./NewEmployeeModal";
import ResetPasswordModal from "./ResetPasswordModal";

type Tab = "all" | "active" | "invited" | "deactivated";
const TABS: Tab[] = ["all", "active", "invited", "deactivated"];
const STATUS_TONE: Record<TeamStatus, BadgeTone> = { active: "success", invited: "warning", expired: "neutral", deactivated: "neutral" };
const inTab = (r: TeamRow, tab: Tab) => tab === "all" || r.status === tab || (tab === "invited" && r.status === "expired");

export default function TeamView({
  rows, roles, buildings, allBuildingsAllowed, canInvite, canEdit, callerIsOwner, heading,
}: {
  rows: TeamRow[];
  roles: InviteRole[];
  buildings: { id: string; name: string }[];
  allBuildingsAllowed: boolean;
  canInvite: boolean;
  canEdit: boolean;
  callerIsOwner: boolean;
  heading: ReactNode;
}) {
  const t = useTranslations("settings.team");
  const tRoles = useTranslations("settings.roles");
  const locale = useLocale();
  const router = useRouter();
  const confirm = useConfirmDialog();
  const canSeeRoles = useCan("roles", "VIEW");

  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<TeamRow | null>(null);

  const roleLabel = (r: { roleKey: string | null; roleName: string }) => (r.roleKey ? tRoles(r.roleKey) : r.roleName);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) =>
      inTab(r, tab) && (!role || (r.roleKey ?? r.roleName) === role) &&
      (!q || [r.name, r.email, r.phone, r.jobTitle].some((v) => v?.toLowerCase().includes(q))));
  }, [rows, tab, role, search]);

  const roleOptions = [...new Map(rows.map((r) => [r.roleKey ?? r.roleName, roleLabel(r)]))].map(([value, label]) => ({ value, label }));
  const quickFilters: QuickFilter[] = TABS.map((k) => ({ id: k, label: t(`tabs.${k}`), count: rows.filter((r) => inTab(r, k)).length }));

  async function run(action: Promise<TeamResult>, done: string) {
    const res = await action;
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(res.message ?? done);
    router.refresh();
  }

  async function toggleActive(r: TeamRow) {
    const active = r.status === "deactivated";
    if (!active) {
      const { confirmed } = await confirm({
        title: t("account.deactivateTitle", { name: r.name }), description: t("account.deactivateBody"),
        tone: "destructive", confirmLabel: t("account.deactivate"), cancelLabel: t("common.cancel"),
      });
      if (!confirmed) return;
    }
    await run(setMemberActive(r.id, active), t(active ? "account.reactivated" : "account.deactivated"));
  }

  async function cancelInvite(r: TeamRow) {
    const { confirmed } = await confirm({
      title: t("pending.cancelDialogTitle"), description: t("pending.cancelDialogDescription", { email: r.email }),
      tone: "destructive", confirmLabel: t("pending.cancelDialogConfirm"), cancelLabel: t("pending.cancelDialogKeep"),
    });
    if (confirmed) await run(cancelInvitation(r.id), t("pending.cancelled"));
  }

  async function copyLink(r: TeamRow) {
    try {
      await navigator.clipboard.writeText(`${location.origin}/invite/${r.token}`);
      toast.success(t("pending.linkCopied"));
    } catch { toast.error(t("errors.generic")); }
  }

  const open = (r: TeamRow) => { if (r.kind === "member") router.push(`/dashboard/settings/team/${r.id}`); };
  const icon = "h-4 w-4";
  const rowActions = (r: TeamRow) => r.kind === "invite" ? [
    { id: "resend", label: t("pending.resendTitle"), icon: <ArrowPathIcon className={icon} />, visible: canInvite, onClick: () => run(resendInvitation(r.id), "") },
    { id: "copy", label: t("pending.copyLink"), icon: <LinkIcon className={icon} />, visible: !!r.token && r.status === "invited", onClick: () => copyLink(r) },
    { id: "cancel", label: t("pending.cancelTitle"), icon: <XMarkIcon className={icon} />, variant: "destructive" as const, visible: canInvite, onClick: () => cancelInvite(r) },
  ] : [
    canEdit && (!r.isOwner || r.isMe)
      ? { id: "edit", label: t("list.edit"), icon: <PencilSquareIcon className={icon} />, onClick: () => open(r) }
      : { id: "view", label: t("list.view"), icon: <EyeIcon className={icon} />, onClick: () => open(r) },
    { id: "password", label: t("password.reset"), icon: <KeyIcon className={icon} />,
      visible: callerIsOwner && !r.isOwner && !r.isMe, onClick: () => setResetting(r) },
    { id: "deactivate", label: t("account.deactivate"), icon: <NoSymbolIcon className={icon} />, variant: "destructive" as const,
      visible: callerIsOwner && !r.isOwner && !r.isMe && r.status === "active", onClick: () => toggleActive(r) },
    { id: "reactivate", label: t("account.reactivate"), icon: <PlayIcon className={icon} />,
      visible: callerIsOwner && r.status === "deactivated", onClick: () => toggleActive(r) },
  ];

  const date = (iso: string) => new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Muscat",
  }).format(new Date(iso));

  const c = defineColumns<TeamRow>();
  const dash = <span className="text-sm text-fg-tertiary">—</span>;
  const columns = [
    c.custom<string>({
      id: "name", header: t("list.employee"), accessorFn: (r) => r.name, sortingFn: "alphanumeric", meta: { mobile: "title" },
      cell: ({ row: { original: r } }) => (
        <div className="flex items-center gap-3 min-w-0">
          <span aria-hidden="true" className={`flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full text-sm font-semibold ${r.status === "active" ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-500"}`}>
            {r.name[0].toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {r.kind === "member" ? (
                <Link href={`/dashboard/settings/team/${r.id}`} className="truncate text-sm font-semibold text-fg hover:text-brand-600 transition-colors">{r.name}</Link>
              ) : (
                <span className="truncate text-sm font-medium text-fg">{r.email}</span>
              )}
              {r.isMe && <Badge tone="info" appearance="subtle" size="sm">{t("staff.you")}</Badge>}
            </div>
            {r.jobTitle && <p className="truncate text-xs text-fg-secondary">{r.jobTitle}</p>}
            <p className="truncate text-xs text-fg-tertiary">{r.kind === "member" ? r.email : t("pending.invitedBy", { name: r.invitedBy ?? "" })}</p>
          </div>
        </div>
      ),
    }),
    c.custom<string | null>({
      id: "phone", header: t("fields.phone"), accessorFn: (r) => r.phone, enableSorting: false, meta: { mobile: "detail", mobilePriority: 3 },
      cell: ({ row: { original: r } }) => (r.phone ? <span dir="ltr" className="whitespace-nowrap text-sm text-fg-secondary ltr-numbers">{r.phone}</span> : dash),
    }),
    c.custom<string>({
      id: "role", header: t("fields.role"), accessorFn: roleLabel, sortingFn: "alphanumeric", meta: { mobile: "detail", mobilePriority: 1 },
      cell: ({ row: { original: r } }) => (
        <div className="flex flex-col items-start gap-1">
          <Badge {...(r.roleKey ? getUserRoleBadge(r.roleKey as UserRoleKey) : { tone: "neutral", appearance: "subtle" })} size="sm">{roleLabel(r)}</Badge>
          {r.exceptions > 0 && <span className="text-xs text-warning-700">{t("list.exceptions", { count: r.exceptions })}</span>}
        </div>
      ),
    }),
    c.custom<string>({
      id: "status", header: t("list.status"), accessorFn: (r) => r.status, meta: { mobile: "status" },
      cell: ({ row: { original: r } }) => <Badge tone={STATUS_TONE[r.status]} appearance="subtle" size="sm">{t(`status.${r.status}`)}</Badge>,
    }),
    c.custom<number>({
      id: "buildings", header: t("fields.buildings"), accessorFn: (r) => r.buildings?.length ?? Infinity, meta: { mobile: "detail", mobilePriority: 4 },
      cell: ({ row: { original: r } }) => (
        <span className="text-sm text-fg-secondary" title={r.buildings?.join(", ")}>
          {!r.buildings ? t("buildings.allBuildings") : r.buildings.length === 1 ? r.buildings[0] : t("buildings.count", { count: r.buildings.length })}
        </span>
      ),
    }),
    c.custom<string | null>({
      id: "lastSeen", header: t("list.lastSeen"), accessorFn: (r) => r.lastSeen ?? "", meta: { mobile: "detail", mobilePriority: 5 },
      cell: ({ row: { original: r } }) => (
        <span className="whitespace-nowrap text-sm text-fg-tertiary">
          {r.lastSeen ? date(r.lastSeen) : r.expiresAt ? t(r.status === "expired" ? "list.expiredOn" : "list.validUntil", { date: date(r.expiresAt) }) : t("list.never")}
        </span>
      ),
    }),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        {heading}
        <div className="flex items-center gap-2">
          {canSeeRoles && (
            <Link href="/dashboard/settings/roles" className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50 transition-colors">
              <ShieldCheckIcon className="h-4 w-4" />{t("header.roles")}
            </Link>
          )}
          {canInvite && <Button onClick={() => setAdding(true)} leftIcon={<UserPlusIcon className="h-4 w-4" />}>{t("newEmployee.title")}</Button>}
        </div>
      </div>

      <FilterBar
        search={{ value: search, onChange: setSearch, placeholder: t("list.search") }}
        quickFilters={quickFilters}
        activeQuickFilter={tab}
        onQuickFilterChange={(k) => setTab(k as Tab)}
        filters={[{
          id: "role", type: "select", label: t("fields.role"), value: role, allValue: "", onChange: setRole,
          options: [{ value: "", label: t("list.allRoles") }, ...roleOptions],
        }]}
        activeFiltersDisplay="chips"
        onClearAll={() => setRole("")}
      />

      <DataTable<TeamRow>
        data={filtered}
        columns={columns}
        mode="client"
        sorting={{ state: sorting, onChange: setSorting }}
        rowActions={rowActions}
        onRowClick={open}
        rowVariant={(r) => (r.status === "deactivated" || r.status === "expired" ? "inactive" : "default")}
        hasActiveFilters={tab !== "all" || !!search || !!role}
        emptyState={<EmptyState title={t("list.empty")} />}
        aria-label={t("header.title")}
      />

      {resetting && <ResetPasswordModal member={resetting} onClose={() => setResetting(null)} />}
      {adding && (
        <NewEmployeeModal
          roles={roles}
          buildings={buildings}
          allBuildingsAllowed={allBuildingsAllowed}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}
