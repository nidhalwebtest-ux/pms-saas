import { getTranslations } from "next-intl/server";
import { UsersIcon } from "@heroicons/react/24/outline";
import { prisma } from "@/lib/prisma";
import { assertView } from "@/lib/access";
import { ensureSystemRoles } from "@/lib/rbac-server";
import { ALL_ENTITY_KEYS, exceeds, normalizeMatrix, overridesFrom } from "@/lib/rbac";
import { getSessionAccessibleProperties } from "@/lib/property-scope";
import { lastSignIns } from "@/lib/team";
import TeamView from "./TeamView";

export type TeamStatus = "active" | "deactivated" | "invited" | "expired";

export interface TeamRow {
  id: string;
  kind: "member" | "invite";
  name: string;
  email: string;
  jobTitle: string | null;
  phone: string | null;
  /** System role key, or null for a custom role (then `roleName` is shown as is). */
  roleKey: string | null;
  roleName: string;
  exceptions: number;
  /** null = all buildings. */
  buildings: string[] | null;
  lastSeen: string | null;
  status: TeamStatus;
  isOwner: boolean;
  isMe: boolean;
  expiresAt: string | null;
  invitedBy: string | null;
  /** Invitation link, for the owner only. */
  token: string | null;
}

const EXPIRED_SHOWN_MS = 30 * 24 * 60 * 60 * 1000; // expired invitations stay listed for 30 days

export default async function TeamPage() {
  const access = await assertView("team");
  const orgId = access.organizationId;
  await ensureSystemRoles(orgId);
  const t = await getTranslations("settings.team");
  const now = Date.now();

  const [members, invitations, roles, buildings, mine] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId: orgId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, firstName: true, lastName: true, email: true, phone: true, jobTitle: true, role: true,
        deactivatedAt: true, permissionOverrides: true,
        assignedRole: { select: { name: true, key: true, permissions: true } },
        assignedProperties: { select: { property: { select: { name: true } } } },
      },
    }),
    prisma.invitation.findMany({
      where: { organizationId: orgId, usedAt: null, cancelledAt: null, expiresAt: { gt: new Date(now - EXPIRED_SHOWN_MS) } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true, email: true, role: true, token: true, expiresAt: true, propertyIds: true,
        assignedRole: { select: { name: true, key: true } },
        invitedBy: { select: { firstName: true, email: true } },
      },
    }),
    prisma.role.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, key: true, permissions: true },
      orderBy: [{ isSystem: "desc" }, { name: "asc" }],
    }),
    prisma.property.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, isArchived: true },
      orderBy: { name: "asc" },
    }),
    getSessionAccessibleProperties(),
  ]);
  const seen = await lastSignIns(members.map((m) => m.id));
  const buildingName = new Map(buildings.map((b) => [b.id, b.name]));
  const memberEmails = new Set(members.map((m) => m.email));
  const liveInvites = new Set(invitations.filter((i) => i.expiresAt.getTime() > now).map((i) => i.email));
  const shownExpired = new Set<string>();

  const rows: TeamRow[] = [
    ...members.map((m): TeamRow => ({
      id: m.id,
      kind: "member",
      name: [m.firstName, m.lastName].filter(Boolean).join(" ") || m.email.split("@")[0],
      email: m.email,
      jobTitle: m.jobTitle,
      phone: m.phone,
      roleKey: m.assignedRole ? m.assignedRole.key : m.role,
      roleName: m.assignedRole?.name ?? m.role,
      exceptions: m.role === "OWNER" || !m.assignedRole ? 0
        : Object.keys(overridesFrom(normalizeMatrix(m.assignedRole.permissions), m.permissionOverrides)).length,
      buildings: m.role === "OWNER" || !m.assignedProperties.length ? null : m.assignedProperties.map((a) => a.property.name),
      lastSeen: seen.get(m.id)?.toISOString() ?? null,
      status: m.deactivatedAt ? "deactivated" : "active",
      isOwner: m.role === "OWNER",
      isMe: m.id === access.userId,
      expiresAt: null, invitedBy: null, token: null,
    })),
    ...invitations
      // newest first: one expired line per email, and none when a newer invitation or an account exists
      .filter((i) => {
        if (memberEmails.has(i.email)) return false;
        if (i.expiresAt.getTime() > now) return true;
        if (liveInvites.has(i.email) || shownExpired.has(i.email)) return false;
        shownExpired.add(i.email);
        return true;
      })
      .map((i): TeamRow => ({
        id: i.id,
        kind: "invite",
        name: i.email,
        email: i.email,
        jobTitle: null, phone: null,
        roleKey: i.assignedRole ? i.assignedRole.key : i.role,
        roleName: i.assignedRole?.name ?? i.role,
        exceptions: 0,
        buildings: i.propertyIds.length ? i.propertyIds.map((id) => buildingName.get(id)).filter((n): n is string => !!n) : null,
        lastSeen: null,
        status: i.expiresAt.getTime() > now ? "invited" : "expired",
        isOwner: false, isMe: false,
        expiresAt: i.expiresAt.toISOString(),
        invitedBy: i.invitedBy.firstName ?? i.invitedBy.email.split("@")[0],
        token: access.isOwner ? i.token : null,
      })),
  ];

  // Roles this person may hand out when inviting (same rule as the server action).
  const inviteRoles = roles
    .filter((r) => r.key !== "OWNER" && (access.isOwner || (r.key !== "MANAGER" && !exceeds(normalizeMatrix(r.permissions), access.perms))))
    .map((r) => {
      const perms = normalizeMatrix(r.permissions);
      return { id: r.id, name: r.name, key: r.key, granted: ALL_ENTITY_KEYS.filter((k) => perms[k] !== "NONE").length, total: ALL_ENTITY_KEYS.length };
    });

  return (
    <div className="mx-auto max-w-full px-4 sm:px-6 lg:px-8 py-8">
      <TeamView
        rows={rows}
        roles={inviteRoles}
        buildings={buildings.filter((b) => !b.isArchived && (!mine || mine.includes(b.id))).map(({ id, name }) => ({ id, name }))}
        allBuildingsAllowed={mine === null}
        canInvite={access.canCreate("team")}
        canEdit={access.canEdit("team")}
        callerIsOwner={access.isOwner}
        heading={
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-100 rounded-lg"><UsersIcon className="h-6 w-6 text-blue-700" /></div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{t("header.title")}</h1>
              <p className="text-sm text-gray-500">{t("header.description")}</p>
            </div>
          </div>
        }
      />
    </div>
  );
}
