import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/current-user";
import { resolvePermissions, atLeast, type PermissionMap, type PermissionLevel } from "@/lib/rbac";

/**
 * Server-side effective access for the current user. Single source of truth for
 * permission checks in server components / actions / API routes (Phase 2
 * enforcement). Falls back to the legacy enum role's default matrix when the
 * user has no assigned custom role. OWNER always passes.
 */
export interface SessionAccess {
  userId: string;
  organizationId: string;
  role: string;
  roleKey: string | null;
  isOwner: boolean;
  perms: PermissionMap;
  can: (entity: string, level: PermissionLevel) => boolean;
  canView: (entity: string) => boolean;
  canCreate: (entity: string) => boolean;
  canEdit: (entity: string) => boolean;
  canDelete: (entity: string) => boolean;
}

export async function getSessionAccess(): Promise<SessionAccess | null> {
  const dbUser = await getSessionUser();
  if (!dbUser?.organizationId) return null;

  const enumRole = dbUser.role ?? "STAFF";
  const { perms, isOwner, roleKey } = resolvePermissions(enumRole, dbUser.assignedRole, dbUser.permissionOverrides);
  const can = (entity: string, level: PermissionLevel) => isOwner || atLeast(perms, entity, level);

  return {
    userId: dbUser.id,
    organizationId: dbUser.organizationId,
    role: enumRole,
    roleKey,
    isOwner,
    perms,
    can,
    canView: (e) => can(e, "VIEW"),
    canCreate: (e) => can(e, "CREATE"),
    canEdit: (e) => can(e, "EDIT"),
    canDelete: (e) => can(e, "FULL"),
  };
}

/**
 * Page guard: require at least VIEW on `entity` or redirect away. Returns the
 * resolved access so the page can also drive button visibility (canCreate, …).
 */
export async function assertView(entity: string): Promise<SessionAccess> {
  const access = await getSessionAccess();
  if (!access) redirect("/login");
  if (!access.canView(entity)) redirect("/dashboard/no-access");
  return access;
}

/**
 * Page guard for a specific level (e.g. edit pages need EDIT, not just VIEW).
 * Redirects to /login when unauthenticated, /dashboard/no-access when the user
 * lacks `level` on `entity`. Returns the resolved access.
 */
export async function assertCan(entity: string, level: PermissionLevel): Promise<SessionAccess> {
  const access = await getSessionAccess();
  if (!access) redirect("/login");
  if (!access.can(entity, level)) redirect("/dashboard/no-access");
  return access;
}

/**
 * Server-action / API guard: throw unless the user has at least `level` on
 * `entity`. Throws a plain Error("forbidden") for callers to surface.
 */
export async function requireAccess(entity: string, level: PermissionLevel): Promise<SessionAccess> {
  const access = await getSessionAccess();
  if (!access || !access.can(entity, level)) throw new Error("forbidden");
  return access;
}

/**
 * Non-throwing variant for actions that return a result shape:
 * `if (!(await hasAccess("tenants","CREATE"))) return { error: "forbidden" };`
 */
export async function hasAccess(entity: string, level: PermissionLevel): Promise<boolean> {
  const access = await getSessionAccess();
  return !!access && access.can(entity, level);
}

/**
 * Receptionists see only the expenses they submitted themselves, unless their role
 * or a personal exception lets them edit, approve or process expenses.
 */
export async function ownExpensesOnly(): Promise<boolean> {
  const access = await getSessionAccess();
  if (!access) return true;
  return access.role === "STAFF" && !access.isOwner
    && !access.canEdit("expenses") && !access.can("expenseApprove", "FULL") && !access.can("expenseProcess", "FULL");
}

/**
 * API-route guard: returns a 403 NextResponse if the user lacks `level` on
 * `entity`, otherwise null. Usage:
 *   const denied = await forbiddenIfNo("invoices", "CREATE");
 *   if (denied) return denied;
 */
export async function forbiddenIfNo(entity: string, level: PermissionLevel): Promise<NextResponse | null> {
  const access = await getSessionAccess();
  if (!access || !access.can(entity, level)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  return null;
}
