"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { prisma } from "@/lib/prisma";
import { ROLE_LABELS } from "@/lib/permissions";
import { getSessionAccess, type SessionAccess } from "@/lib/access";
import { getSessionUser } from "@/lib/current-user";
import { getSessionAccessibleProperties } from "@/lib/property-scope";
import { DEFAULT_MATRICES, exceeds, normalizeMatrix, overridesFrom, resolvePermissions, type PermissionLevel, type PermissionMap } from "@/lib/rbac";
import { sendInvitationEmail } from "@/lib/email";
import { planLimitMessage } from "@/lib/subscription";
import { deactivateUser, memberRecords, reactivateUser, resetPassword } from "@/lib/team";
import { MUST_CHANGE, passwordProblem } from "@/lib/password";
import type { Prisma, UserRole } from "@prisma/client";

const INVITE_EXPIRY_MS = 72 * 60 * 60 * 1000; // 72 hours
const TEAM_PATH = "/dashboard/settings/team";

export type TeamResult = { ok: true; message?: string } | { ok: false; error: string };

// Rules (checked here, not only hidden in the UI):
//  - inviting, or creating an employee with a password, needs team CREATE; editing details and buildings needs team EDIT
//  - role, personal permissions, password reset, deactivate and remove: the owner only
//  - nobody changes their own access, and the owner account is never changed by others
//  - someone who is not the owner can never give more access than they have themselves

// ── Shared helpers ────────────────────────────────────────────────────────────

const tErr = () => getTranslations("settings.team.errors");

async function allowed(level: PermissionLevel): Promise<SessionAccess | null> {
  const access = await getSessionAccess();
  return access?.can("team", level) ? access : null;
}

async function getOrigin(): Promise<string> {
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "http";
  const host  = h.get("host") ?? "localhost:3000";
  return `${proto}://${host}`;
}

function findMember(access: SessionAccess, id: string) {
  return prisma.user.findFirst({
    where: { id, organizationId: access.organizationId },
    select: {
      id: true, email: true, role: true, deactivatedAt: true, permissionOverrides: true,
      assignedRole: { select: { key: true, permissions: true } },
      assignedProperties: { select: { propertyId: true } },
    },
  });
}

/** A role of this organization that the caller may hand out, or null. */
async function assignableRole(access: SessionAccess, roleId: string) {
  const role = await prisma.role.findFirst({
    where: { id: roleId, organizationId: access.organizationId },
    select: { id: true, key: true, name: true, permissions: true },
  });
  if (!role || role.key === "OWNER") return null;
  const perms = role.key ? normalizeMatrix(DEFAULT_MATRICES[role.key as keyof typeof DEFAULT_MATRICES]) : normalizeMatrix(role.permissions);
  if (!access.isOwner && (role.key === "MANAGER" || exceeds(perms, access.perms))) return null;
  // A custom role has no fixed old-style role behind it: the lowest one is used, and the
  // permission grid decides everything else.
  return { ...role, perms, enumRole: (role.key ?? "STAFF") as UserRole };
}

/** Validated building ids ([] = all buildings), or null when the choice is not allowed. */
async function pickBuildings(access: SessionAccess, input: { all: boolean; propertyIds: string[] }): Promise<string[] | null> {
  const mine = await getSessionAccessibleProperties(); // null = the caller sees every building
  if (input.all) return mine === null ? [] : null;
  const ids = [...new Set(input.propertyIds)];
  if (!ids.length || (mine && ids.some((id) => !mine.includes(id)))) return null;
  const found = await prisma.property.count({ where: { organizationId: access.organizationId, id: { in: ids } } });
  return found === ids.length ? ids : null;
}

const setBuildings = (userId: string, ids: string[]): Prisma.PrismaPromise<unknown>[] => [
  prisma.propertyAssignment.deleteMany({ where: { userId } }),
  prisma.propertyAssignment.createMany({ data: ids.map((propertyId) => ({ userId, propertyId })), skipDuplicates: true }),
];

interface DetailsInput { firstName: string; lastName: string; phone: string; jobTitle: string }

function readDetails(input: DetailsInput) {
  const clean = (v: unknown) => String(v ?? "").trim();
  const firstName = clean(input.firstName), lastName = clean(input.lastName), phone = clean(input.phone), jobTitle = clean(input.jobTitle);
  const fail = (error: "firstNameRequired" | "tooLong" | "phoneInvalid") => ({ ok: false as const, error });
  if (!firstName) return fail("firstNameRequired");
  if ([firstName, lastName, jobTitle].some((v) => v.length > 80) || phone.length > 30) return fail("tooLong");
  if (phone && !/^[+\d][\d\s()-]{5,}$/.test(phone)) return fail("phoneInvalid");
  return { ok: true as const, data: { firstName, lastName: lastName || null, phone: phone || null, jobTitle: jobTitle || null } };
}

/** Checks shared by "invite" and "create with a password". */
async function readNewAccess(access: SessionAccess, input: { email: string; roleId: string; all: boolean; propertyIds: string[] }) {
  const fail = (error: "emailRequired" | "emailInvalid" | "roleNotAllowed" | "pickBuildings" | "memberDeactivated" | "alreadyMember") => ({ ok: false as const, error });
  const email = String(input.email ?? "").trim().toLowerCase();
  if (!email) return fail("emailRequired");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("emailInvalid");
  const role = await assignableRole(access, input.roleId);
  if (!role) return fail("roleNotAllowed");
  const buildings = await pickBuildings(access, input);
  if (!buildings) return fail("pickBuildings");
  const existing = await prisma.user.findFirst({ where: { email, organizationId: access.organizationId }, select: { deactivatedAt: true } });
  if (existing) return fail(existing.deactivatedAt ? "memberDeactivated" : "alreadyMember");
  const pending = await prisma.invitation.findFirst({
    where: { email, organizationId: access.organizationId, usedAt: null, cancelledAt: null, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  return { ok: true as const, email, role, buildings, pending: !!pending };
}

function refresh(memberId?: string) {
  revalidatePath(TEAM_PATH);
  if (memberId) revalidatePath(`${TEAM_PATH}/${memberId}`);
}

// ── Invitations ───────────────────────────────────────────────────────────────

export async function sendInvitation(input: {
  email: string; roleId: string; all: boolean; propertyIds: string[];
}): Promise<TeamResult> {
  const t = await tErr();
  const access = await allowed("CREATE");
  if (!access) return { ok: false, error: t("noPermission") };

  const r = await readNewAccess(access, input);
  if (!r.ok) return { ok: false, error: t(r.error) };
  if (r.pending) return { ok: false, error: t("pendingExists") };
  const { email, role, buildings } = r;
  const orgId = access.organizationId;

  // Subscription seat limit (active members + pending invitations).
  const limitMsg = await planLimitMessage(orgId, "users");
  if (limitMsg) return { ok: false, error: limitMsg };

  const invite = await prisma.invitation.create({
    data: {
      email, role: role.enumRole, roleId: role.id, propertyIds: buildings,
      organizationId: orgId, invitedById: access.userId,
      expiresAt: new Date(Date.now() + INVITE_EXPIRY_MS),
    },
    select: { token: true },
  });
  const sent = await emailInvite(email, invite.token, role.key ? ROLE_LABELS[role.enumRole] : role.name);
  refresh();
  const tInv = await getTranslations("settings.team.invite");
  return { ok: true, message: tInv(sent ? "sentToast" : "savedNotSent", { email }) };
}

async function emailInvite(email: string, token: string, roleLabel: string): Promise<boolean> {
  const me = await getSessionUser();
  try {
    await sendInvitationEmail(email, `${await getOrigin()}/invite/${token}`, me?.firstName ?? "Your team admin", me?.organization?.name ?? "Binaya", roleLabel);
    return true;
  } catch (err) {
    console.error("[team] invitation email failed:", err); // the invitation is saved and can be sent again
    return false;
  }
}

export async function resendInvitation(invitationId: string): Promise<TeamResult> {
  const t = await tErr();
  const access = await allowed("CREATE");
  if (!access) return { ok: false, error: t("noPermission") };

  const invite = await prisma.invitation.findFirst({
    where: { id: invitationId, organizationId: access.organizationId, usedAt: null, cancelledAt: null },
    select: { id: true, email: true, token: true, role: true, expiresAt: true, assignedRole: { select: { key: true, name: true } } },
  });
  if (!invite) return { ok: false, error: t("inviteNotFound") };

  // Reviving an EXPIRED invitation takes a seat again → subscription seat limit.
  if (invite.expiresAt <= new Date()) {
    const limitMsg = await planLimitMessage(access.organizationId, "users");
    if (limitMsg) return { ok: false, error: limitMsg };
  }

  await prisma.invitation.update({ where: { id: invite.id }, data: { expiresAt: new Date(Date.now() + INVITE_EXPIRY_MS) } });
  const custom = invite.assignedRole && !invite.assignedRole.key ? invite.assignedRole.name : null;
  const sent = await emailInvite(invite.email, invite.token, custom ?? ROLE_LABELS[invite.role]);
  refresh();
  const tInv = await getTranslations("settings.team.invite");
  return { ok: true, message: tInv(sent ? "sentToast" : "savedNotSent", { email: invite.email }) };
}

export async function cancelInvitation(invitationId: string): Promise<TeamResult> {
  const t = await tErr();
  const access = await allowed("CREATE");
  if (!access) return { ok: false, error: t("noPermission") };
  const { count } = await prisma.invitation.updateMany({
    where: { id: invitationId, organizationId: access.organizationId, usedAt: null },
    data: { cancelledAt: new Date() },
  });
  refresh();
  return count ? { ok: true } : { ok: false, error: t("inviteNotFound") };
}

// ── Create an employee with a password ────────────────────────────────────────

export async function createMember(input: DetailsInput & {
  email: string; password: string; confirmPassword: string; mustChange: boolean;
  roleId: string; all: boolean; propertyIds: string[];
}): Promise<TeamResult> {
  const t = await tErr();
  const access = await allowed("CREATE");
  if (!access) return { ok: false, error: t("noPermission") };

  const details = readDetails(input);
  if (!details.ok) return { ok: false, error: t(details.error) };
  const r = await readNewAccess(access, input);
  if (!r.ok) return { ok: false, error: t(r.error) };
  const problem = passwordProblem(input.password, input.confirmPassword);
  if (problem) return { ok: false, error: t(problem) };

  // A waiting invitation for this email already holds the seat.
  if (!r.pending) {
    const limitMsg = await planLimitMessage(access.organizationId, "users");
    if (limitMsg) return { ok: false, error: limitMsg };
  }

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email: r.email, password: input.password, email_confirm: true, app_metadata: { [MUST_CHANGE]: input.mustChange !== false },
  });
  if (error || !data.user) {
    if (error?.message.toLowerCase().includes("already")) return { ok: false, error: t("emailTaken") };
    console.error("[team] login not created:", error?.message);
    return { ok: false, error: t("generic") };
  }
  const id = data.user.id;
  try {
    await prisma.$transaction([
      prisma.user.create({
        data: { id, email: r.email, ...details.data, role: r.role.enumRole, roleId: r.role.id, organizationId: access.organizationId },
      }),
      ...setBuildings(id, r.buildings),
      // Their invitation link must not stay usable next to the new account.
      prisma.invitation.updateMany({
        where: { email: r.email, organizationId: access.organizationId, usedAt: null, cancelledAt: null },
        data: { cancelledAt: new Date() },
      }),
    ]);
  } catch (e) {
    console.error("[team] employee not created:", e);
    await admin.auth.admin.deleteUser(id); // don't leave a login without an employee
    return { ok: false, error: t("generic") };
  }
  refresh();
  return { ok: true };
}

// ── Employee details ──────────────────────────────────────────────────────────

export async function updateMemberDetails(memberId: string, input: DetailsInput): Promise<TeamResult> {
  const t = await tErr();
  const access = await allowed("EDIT");
  if (!access) return { ok: false, error: t("noEdit") };
  const member = await findMember(access, memberId);
  if (!member) return { ok: false, error: t("memberNotFound") };
  if (member.role === "OWNER" && member.id !== access.userId) return { ok: false, error: t("ownerCannotChange") };

  const details = readDetails(input);
  if (!details.ok) return { ok: false, error: t(details.error) };
  await prisma.user.update({ where: { id: member.id }, data: details.data });
  refresh(memberId);
  return { ok: true };
}

// ── Access: role, personal permissions, buildings ─────────────────────────────

/** Role and permissions are applied only for the owner; others with team EDIT can change buildings. */
export async function updateMemberAccess(memberId: string, input: {
  roleId?: string; permissions?: PermissionMap; all: boolean; propertyIds: string[];
}): Promise<TeamResult> {
  const t = await tErr();
  const access = await allowed("EDIT");
  if (!access) return { ok: false, error: t("noEdit") };
  const member = await findMember(access, memberId);
  if (!member) return { ok: false, error: t("memberNotFound") };
  if (member.id === access.userId) return { ok: false, error: t("cannotChangeOwnRole") };
  if (member.role === "OWNER") return { ok: false, error: t("ownerCannotChange") };

  if (!access.isOwner) {
    if (input.roleId !== undefined || input.permissions !== undefined) return { ok: false, error: t("ownerOnlyChangeRoles") };
    const theirs = resolvePermissions(member.role, member.assignedRole, member.permissionOverrides).perms;
    if (exceeds(theirs, access.perms)) return { ok: false, error: t("noEdit") };
    // A caller limited to some buildings can't touch someone who sees others.
    const mine = await getSessionAccessibleProperties();
    const now = member.assignedProperties.map((a) => a.propertyId);
    if (mine && (!now.length || now.some((id) => !mine.includes(id)))) return { ok: false, error: t("noEdit") };
  }
  const buildings = await pickBuildings(access, input);
  if (!buildings) return { ok: false, error: t("pickBuildings") };

  const data: Prisma.UserUncheckedUpdateInput = {};
  if (access.isOwner) {
    const role = await assignableRole(access, input.roleId ?? "");
    if (!role) return { ok: false, error: t("roleNotAllowed") };
    data.roleId = role.id;
    data.role = role.enumRole;
    data.permissionOverrides = overridesFrom(role.perms, input.permissions) as Prisma.InputJsonObject;
  }
  await prisma.$transaction([prisma.user.update({ where: { id: member.id }, data }), ...setBuildings(member.id, buildings)]);
  refresh(memberId);
  return { ok: true };
}

// ── Deactivate / reactivate / remove (owner only) ─────────────────────────────

async function ownerTarget(memberId: string) {
  const t = await tErr();
  const access = await getSessionAccess();
  if (!access?.isOwner) return { error: t("ownerOnlyRemove") };
  const member = await findMember(access, memberId);
  if (!member) return { error: t("memberNotFound") };
  if (member.id === access.userId) return { error: t("cannotRemoveSelf") };
  if (member.role === "OWNER") return { error: t("ownerCannotRemove") };
  return { access, member };
}

export async function setMemberActive(memberId: string, active: boolean): Promise<TeamResult> {
  const t = await tErr();
  const r = await ownerTarget(memberId);
  if ("error" in r) return { ok: false, error: r.error as string };
  if (active === !r.member.deactivatedAt) return { ok: true };
  if (active) {
    const limitMsg = await planLimitMessage(r.access.organizationId, "users");
    if (limitMsg) return { ok: false, error: limitMsg };
  }
  const done = active ? await reactivateUser(memberId) : await deactivateUser(memberId);
  refresh(memberId);
  return done ? { ok: true } : { ok: false, error: t("generic") };
}

export async function resetMemberPassword(memberId: string, input: {
  password: string; confirmPassword: string; mustChange: boolean;
}): Promise<TeamResult> {
  const t = await tErr();
  const access = await getSessionAccess();
  if (!access?.isOwner) return { ok: false, error: t("ownerOnlyPassword") };
  const member = await findMember(access, memberId);
  if (!member) return { ok: false, error: t("memberNotFound") };
  if (member.id === access.userId) return { ok: false, error: t("ownPassword") };
  if (member.role === "OWNER") return { ok: false, error: t("ownerCannotChange") };
  const problem = passwordProblem(input.password, input.confirmPassword);
  if (problem) return { ok: false, error: t(problem) };
  return (await resetPassword(member, input.password, input.mustChange !== false)) ? { ok: true } : { ok: false, error: t("generic") };
}

/** Permanent removal, only for someone with no recorded work; otherwise deactivate. */
export async function removeTeamMember(memberId: string): Promise<TeamResult> {
  const t = await tErr();
  const r = await ownerTarget(memberId);
  if ("error" in r) return { ok: false, error: r.error as string };
  if ((await memberRecords(memberId)).total > 0) return { ok: false, error: t("hasRecords") };

  // Database first: if it refuses, the login is still intact.
  await prisma.$transaction([
    prisma.invitation.updateMany({ where: { invitedById: memberId }, data: { invitedById: r.access.userId } }),
    prisma.user.delete({ where: { id: memberId } }),
  ]);
  const { error } = await createAdminClient().auth.admin.deleteUser(memberId);
  if (error) console.error("[team] login not deleted:", memberId, error.message);
  refresh();
  return { ok: true };
}
