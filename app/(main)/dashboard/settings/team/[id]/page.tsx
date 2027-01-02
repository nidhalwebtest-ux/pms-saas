import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { Badge, getUserRoleBadge, type UserRoleKey } from "@/components/ui";
import { prisma } from "@/lib/prisma";
import { assertView } from "@/lib/access";
import { ensureSystemRoles } from "@/lib/rbac-server";
import { exceeds, normalizeMatrix, resolvePermissions } from "@/lib/rbac";
import { getSessionAccessibleProperties } from "@/lib/property-scope";
import { lastSignIns, memberRecords } from "@/lib/team";
import DetailsForm from "./DetailsForm";
import AccessForm from "./AccessForm";
import AccountActions from "./AccountActions";

export default async function TeamMemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await assertView("team");
  const orgId = access.organizationId;
  await ensureSystemRoles(orgId);

  const member = await prisma.user.findFirst({
    where: { id, organizationId: orgId },
    select: {
      id: true, firstName: true, lastName: true, email: true, phone: true, jobTitle: true, role: true, roleId: true,
      createdAt: true, deactivatedAt: true, permissionOverrides: true,
      assignedRole: { select: { name: true, key: true, permissions: true } },
      assignedProperties: { select: { propertyId: true } },
    },
  });
  if (!member) notFound();

  const [t, tRoles, locale, roles, buildings, records, seen, mine] = await Promise.all([
    getTranslations("settings.team"),
    getTranslations("settings.roles"),
    getLocale(),
    prisma.role.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, key: true, permissions: true },
      orderBy: [{ isSystem: "desc" }, { name: "asc" }],
    }),
    prisma.property.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, isArchived: true }, orderBy: { name: "asc" } }),
    memberRecords(id),
    lastSignIns([id]),
    getSessionAccessibleProperties(),
  ]);

  const isMe = member.id === access.userId;
  const isOwner = member.role === "OWNER";
  const canEditDetails = access.canEdit("team") && (!isOwner || isMe);
  const assigned = member.assignedProperties.map((a) => a.propertyId);
  const { perms } = resolvePermissions(member.role, member.assignedRole, member.permissionOverrides);
  // Same rules as updateMemberAccess.
  const canEditBuildings = access.canEdit("team") && !isMe && !isOwner && (access.isOwner || (
    !exceeds(perms, access.perms) && (!mine || (assigned.length > 0 && assigned.every((p) => mine.includes(p))))));

  const name = [member.firstName, member.lastName].filter(Boolean).join(" ") || member.email.split("@")[0];
  const roleKey = member.assignedRole ? member.assignedRole.key : member.role;
  const fmt = (d: Date, time = false) => new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Muscat", ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(d);
  const last = seen.get(id);

  const facts: [string, string][] = [
    [t("list.lastSeen"), last ? fmt(last, true) : t("list.never")],
    [t("detail.joined"), fmt(member.createdAt)],
    [t("detail.reservations"), String(records.reservations)],
    [t("detail.invoices"), String(records.invoices)],
    [t("detail.payments"), String(records.payments)],
    [t("detail.expenses"), String(records.expenses)],
  ];

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <Link href="/dashboard/settings/team" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900 transition-colors">
        <ArrowLeftIcon className="h-3.5 w-3.5 rtl:rotate-180" />{t("detail.back")}
      </Link>

      <div className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-gray-200">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xl font-bold text-blue-700">{name[0].toUpperCase()}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold text-gray-900">{name}</h1>
              {isMe && <Badge tone="info" appearance="subtle" size="sm">{t("staff.you")}</Badge>}
              <Badge {...(roleKey ? getUserRoleBadge(roleKey as UserRoleKey) : { tone: "neutral", appearance: "subtle" })} size="sm">
                {roleKey ? tRoles(roleKey) : member.assignedRole?.name}
              </Badge>
              <Badge tone={member.deactivatedAt ? "neutral" : "success"} appearance="subtle" size="sm">{t(member.deactivatedAt ? "status.deactivated" : "status.active")}</Badge>
            </div>
            <p className="mt-1 text-sm text-gray-500">{[member.jobTitle, member.email].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-gray-100 pt-4 sm:grid-cols-3 lg:grid-cols-6">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-gray-500">{k}</dt>
              <dd className="mt-0.5 text-sm font-semibold text-gray-900">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <DetailsForm
        member={{ id, email: member.email, firstName: member.firstName ?? "", lastName: member.lastName ?? "", phone: member.phone ?? "", jobTitle: member.jobTitle ?? "" }}
        readOnly={!canEditDetails}
      />

      {isOwner ? (
        <div className="rounded-xl bg-white p-6 text-sm text-gray-600 shadow-sm ring-1 ring-gray-200">{t("access.ownerNote")}</div>
      ) : (
        <AccessForm
          // fresh state after a save, so "changed" marks and the save button start clean
          key={JSON.stringify([member.roleId, perms, assigned])}
          memberId={id}
          roles={roles.filter((r) => r.key !== "OWNER").map((r) => ({ id: r.id, name: r.name, key: r.key, permissions: normalizeMatrix(r.permissions) }))}
          roleId={member.roleId ?? roles.find((r) => r.key === member.role)?.id ?? ""}
          permissions={perms}
          buildings={buildings.filter((b) => (!b.isArchived && (!mine || mine.includes(b.id))) || assigned.includes(b.id)).map(({ id, name }) => ({ id, name }))}
          assigned={assigned}
          canEditRole={access.isOwner && !isMe}
          canEditBuildings={canEditBuildings}
          allBuildingsAllowed={mine === null}
          isMe={isMe}
        />
      )}

      {access.isOwner && !isMe && !isOwner && (
        <AccountActions memberId={id} name={name} email={member.email} active={!member.deactivatedAt} hasRecords={records.total > 0} />
      )}
    </div>
  );
}
