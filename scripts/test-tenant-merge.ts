/**
 * Verifies lib/tenant-merge.ts against a REAL Postgres.
 *
 *   DATABASE_URL=postgresql://…/throwaway npx tsx scripts/test-tenant-merge.ts
 *
 * ⚠ Point it at a throwaway database only (run `prisma db push` against it
 * first): it writes fixture data. It refuses to run against a supabase.co /
 * pooler host.
 */
import assert from "node:assert/strict";
import { Prisma, PrismaClient } from "@prisma/client";
import { mergeTenantRecords } from "@/lib/tenant-merge";

const url = process.env.DATABASE_URL ?? "";
if (!url || /supabase|pooler/.test(url)) {
  console.error("Refusing to run: DATABASE_URL must be a throwaway local database.");
  process.exit(1);
}
const db = new PrismaClient({ datasourceUrl: url });

(async () => {
  const org = await db.organization.create({ data: { name: "T" } });
  const org2 = await db.organization.create({ data: { name: "T2" } });
  const prop = await db.property.create({ data: { name: "P", organizationId: org.id } });
  const mk = (o: Partial<Prisma.TenantUncheckedCreateInput> & { firstName: string; lastName: string }) => db.tenant.create({ data: { organizationId: org.id, phone: "91111112", ...o } });
  const A = await mk({ firstName: "Ali", lastName: "Hassan", idNumber: "111", classification: "regular", tags: ["x"], internalNotes: "n1", createdAt: new Date("2026-01-01") });
  const B = await mk({ firstName: "Aly", lastName: "Hasan", phone: "92222223", email: "b@b.c", idNumber: "222", idExpiryDate: new Date("2030-01-01"), classification: "blacklisted", tags: ["x","y"], internalNotes: "n2" });
  const C = await mk({ firstName: "Ali", lastName: "H" });
  const X = await db.tenant.create({ data: { organizationId: org2.id, firstName: "O", lastName: "O", phone: "1" } });
  const res = (t: { id: string }) => db.reservation.create({ data: { organizationId: org.id, tenantId: t.id, startDate: new Date(), endDate: new Date(Date.now()+864e5), totalPrice: 10, amount: 10 } });
  const r1 = await res(A), r2 = await res(B);
  const inv = await db.invoice.create({ data: { organizationId: org.id, tenantId: B.id, reservationId: r2.id, propertyId: prop.id, invoiceNumber: "I1", totalAmount: "10.125", balanceDue: "0.125", amountPaid: "10", subtotal: "10.125", dueDate: new Date(), issueDate: new Date(), periodStart:new Date(), periodEnd:new Date() } });
  await db.payment.create({ data: { organizationId: org.id, tenantId: B.id, reservationId: r2.id, amount: "10.000", method: "CASH", date: new Date() } });
  await db.shareLink.create({ data: { code: "c"+Date.now(), organizationId: org.id, docType: "ledger", docId: B.id } });
  const before = await db.invoice.aggregate({ where: { organizationId: org.id }, _sum: { totalAmount: true, balanceDue: true } });

  // other company / self
  assert.deepEqual(await mergeTenantRecords(db, { organizationId: org.id, keepId: A.id, mergeId: X.id, userId: null }), { ok: false, error: "not_found" });
  assert.deepEqual(await mergeTenantRecords(db, { organizationId: org.id, keepId: A.id, mergeId: A.id, userId: null }), { ok: false, error: "same" });
  // chain: C into B, then B into A
  assert.equal((await mergeTenantRecords(db, { organizationId: org.id, keepId: B.id, mergeId: C.id, userId: null })).ok, true);
  // two users merging the same pair in opposite directions at once: exactly one wins
  const both = await Promise.all([
    mergeTenantRecords(db, { organizationId: org.id, keepId: A.id, mergeId: B.id, userId: "u", selections: { name: "merge", phone: "keep", identity: "merge" } }),
    mergeTenantRecords(db, { organizationId: org.id, keepId: B.id, mergeId: A.id, userId: "u", selections: { name: "keep", phone: "merge", identity: "keep" } }),
  ]);
  assert.equal(both.filter((r) => r.ok).length, 1, JSON.stringify(both));
  const [K, M] = both[0].ok ? [A, B] : [B, A];
  const k = await db.tenant.findUniqueOrThrow({ where: { id: K.id } }), m = await db.tenant.findUniqueOrThrow({ where: { id: M.id } }), c = await db.tenant.findUniqueOrThrow({ where: { id: C.id } });
  const left = { where: { tenantId: M.id } };
  assert.deepEqual([await db.reservation.count(left), await db.invoice.count(left), await db.payment.count(left)], [0, 0, 0]);
  assert.equal(await db.reservation.count({ where: { tenantId: K.id } }), 2);
  assert.equal(await db.invoice.count({ where: { tenantId: K.id } }), 1);
  assert.equal(await db.payment.count({ where: { tenantId: K.id } }), 1);
  assert.deepEqual(await db.invoice.aggregate({ where: { organizationId: org.id }, _sum: { totalAmount: true, balanceDue: true } }), before);
  assert.equal(k.firstName + k.lastName, "AlyHasan"); assert.equal(k.phone, "91111112"); assert.equal(k.phoneSecondary, "92222223");
  assert.equal(k.idNumber, "222"); assert.equal(k.idExpiryDate?.getUTCFullYear(), 2030); assert.equal(k.email, "b@b.c");
  assert.equal(k.classification, "blacklisted"); assert.deepEqual([...k.tags].sort(), ["x", "y"]); assert.ok(k.internalNotes?.includes("n1") && k.internalNotes.includes("n2"));
  assert.equal(m.isActive, false); assert.equal(m.mergedIntoId, K.id); assert.equal(c.mergedIntoId, K.id); assert.equal(k.mergedIntoId, null);
  assert.equal((await db.shareLink.findFirstOrThrow({ where: { organizationId: org.id } })).docId, K.id);
  assert.equal(await db.tenantMerge.count({ where: { organizationId: org.id } }), 2);
  console.log("✓ Tenant merge: records, balances, fields, history, and concurrent merges are correct.");
  await db.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
