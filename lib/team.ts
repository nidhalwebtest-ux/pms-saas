import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createAdminClient } from "@/utils/supabase/admin";
import { MUST_CHANGE } from "@/lib/password";

/** Work an employee's name is attached to. Any of it means "deactivate", never "delete". */
const RECORDS = {
  createdReservations: true, invoicesGeneratedReservations: true, performedActivities: true, createdCharges: true,
  createdInvoices: true, receivedPayments: true, createdReturns: true, processedRefunds: true,
  submittedExpenses: true, reviewedExpenses: true, processedExpenses: true,
  createdTenants: true, unitNotes: true, cashierSessions: true, importJobs: true,
} as const;

export interface MemberRecords { reservations: number; invoices: number; payments: number; expenses: number; total: number }

export async function memberRecords(userId: string): Promise<MemberRecords> {
  const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { _count: { select: RECORDS } } });
  const c = row._count;
  return {
    reservations: c.createdReservations,
    invoices: c.createdInvoices,
    payments: c.receivedPayments,
    expenses: c.submittedExpenses,
    total: Object.values(c).reduce((a, b) => a + b, 0),
  };
}

/** Last sign-in per user id, from Supabase Auth. Empty if it can't be read. */
export async function lastSignIns(userIds: string[]): Promise<Map<string, Date>> {
  if (!userIds.length) return new Map();
  try {
    const rows = await prisma.$queryRaw<{ id: string; at: Date | null }[]>`
      SELECT id::text AS id, last_sign_in_at AS at FROM auth.users WHERE id::text IN (${Prisma.join(userIds)})`;
    return new Map(rows.filter((r) => r.at).map((r) => [r.id, r.at as Date]));
  } catch (e) {
    console.error("[team] last sign-in lookup failed:", e);
    return new Map();
  }
}

/** True when the account exists but was deactivated. */
export async function isDeactivated(userId: string): Promise<boolean> {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { deactivatedAt: true } });
  return !!row?.deactivatedAt;
}

/**
 * Stop an employee from using the system, immediately: no new sign-in (ban), and open
 * sessions are deleted so every page, action and API route refuses them at once.
 * Returns false, with nothing changed, when sign-in could not be blocked.
 */
export async function deactivateUser(userId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" }); // 100 years
  if (error) { console.error("[team] ban failed:", error.message); return false; }
  try {
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { deactivatedAt: new Date() } }),
      prisma.$executeRaw`DELETE FROM auth.sessions WHERE user_id = ${userId}::uuid`,
    ]);
    return true;
  } catch (e) {
    console.error("[team] deactivate failed:", e);
    await admin.auth.admin.updateUserById(userId, { ban_duration: "none" });
    return false;
  }
}

/**
 * Give an employee a new password. Every open session of theirs ends, and a sign-in lock
 * from too many wrong attempts is lifted.
 */
export async function resetPassword(user: { id: string; email: string }, password: string, mustChange: boolean): Promise<boolean> {
  const { error } = await createAdminClient().auth.admin.updateUserById(user.id, { password, app_metadata: { [MUST_CHANGE]: mustChange } });
  if (error) { console.error("[team] password reset failed:", error.message); return false; }
  await prisma.$executeRaw`DELETE FROM auth.sessions WHERE user_id = ${user.id}::uuid`;
  await prisma.loginAttempt.deleteMany({ where: { email: user.email } });
  return true;
}

export async function reactivateUser(userId: string): Promise<boolean> {
  const { error } = await createAdminClient().auth.admin.updateUserById(userId, { ban_duration: "none" });
  if (error) { console.error("[team] unban failed:", error.message); return false; }
  await prisma.user.update({ where: { id: userId }, data: { deactivatedAt: null } });
  return true;
}
