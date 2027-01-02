/**
 * Merging two tenant records: which value wins for each field, and the database
 * work. No session checks here: callers must verify the user first.
 */
import type { Prisma, PrismaClient, Tenant } from "@prisma/client";
import { normalizeIdNumber, normalizePhone } from "@/lib/tenant-duplicates";

/**
 * Fields the user chooses between when both records have a different value.
 * "name" and "identity" move as a block so a first name is never paired with
 * the other record's last name, nor an ID number with the other one's photos.
 */
export const MERGE_CHOICES = {
  name:                   ["firstName", "lastName"],
  fullNameArabic:         ["fullNameArabic"],
  identity:               ["idType", "idNumber", "nationalId", "idExpiryDate", "idDocumentFront", "idDocumentBack"],
  phone:                  ["phone"],
  phoneSecondary:         ["phoneSecondary"],
  whatsappNumber:         ["whatsappNumber"],
  email:                  ["email"],
  nationality:            ["nationality"],
  gender:                 ["gender"],
  dateOfBirth:            ["dateOfBirth"],
  address:                ["country", "city", "addressLine"],
  emergency:              ["emergencyContactName", "emergencyContactPhone", "emergencyContactRelation"],
  tenantType:             ["tenantType", "corporateName", "corporateContact"],
  source:                 ["source"],
  classification:         ["classification"],
  preferredFloor:         ["preferredFloor"],
  preferredUnitType:      ["preferredUnitType"],
  preferredPaymentMethod: ["preferredPaymentMethod"],
  specialRequests:        ["specialRequests"],
} as const satisfies Record<string, readonly (keyof Tenant)[]>;

export type MergeChoice = keyof typeof MERGE_CHOICES;
export const MERGE_CHOICE_KEYS = Object.keys(MERGE_CHOICES) as MergeChoice[];

/** The value shown to the user, and used to tell whether the two records differ. */
const LEAD: Partial<Record<MergeChoice, (t: Tenant) => unknown>> = {
  name:       (t) => `${t.firstName} ${t.lastName}`.trim(),
  identity:   (t) => t.idNumber || t.nationalId,
  address:    (t) => [t.addressLine, t.city, t.country].filter(Boolean).join(", "),
  emergency:  (t) => [t.emergencyContactName, t.emergencyContactPhone].filter(Boolean).join(" · "),
};

export function choiceValue(t: Tenant, choice: MergeChoice): string | null {
  const v = LEAD[choice] ? LEAD[choice]!(t) : t[MERGE_CHOICES[choice][0]];
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return v ? String(v) : null;
}

const same = (choice: MergeChoice, a: string, b: string) => {
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const normalize = choice === "identity" ? normalizeIdNumber
    : ["phone", "phoneSecondary", "whatsappNumber"].includes(choice) ? normalizePhone : null;
  // Filler values normalize to null: two different ones are still a conflict.
  return !!normalize && normalize(a) !== null && normalize(a) === normalize(b);
};

/** True when both records hold a value and the values differ. */
export function isConflict(keep: Tenant, merge: Tenant, choice: MergeChoice): boolean {
  const a = choiceValue(keep, choice), b = choiceValue(merge, choice);
  return !!a && !!b && !same(choice, a, b);
}

const CLASS_RANK: Record<string, number> = { blacklisted: 2, vip: 1 };

/** Which record a field comes from when the user hasn't chosen. */
export function defaultSide(keep: Tenant, merge: Tenant, choice: MergeChoice): "keep" | "merge" {
  if (!choiceValue(keep, choice) && choiceValue(merge, choice)) return "merge";
  // A blacklist or VIP flag must not disappear silently.
  if (choice === "classification" &&
      (CLASS_RANK[merge.classification] ?? 0) > (CLASS_RANK[keep.classification] ?? 0)) return "merge";
  return "keep";
}

const earliest = (a: Date | null, b: Date | null) => (a && b ? (a < b ? a : b) : a ?? b);
const latest   = (a: Date | null, b: Date | null) => (a && b ? (a > b ? a : b) : a ?? b);

export type MergeSelections = Partial<Record<MergeChoice, "keep" | "merge">>;

/** The kept tenant's new values. */
export function resolveMergedFields(keep: Tenant, merge: Tenant, selections: MergeSelections = {}) {
  const out: Record<string, unknown> = {};
  for (const choice of MERGE_CHOICE_KEYS) {
    const conflict = isConflict(keep, merge, choice);
    const side = (conflict && selections[choice]) || defaultSide(keep, merge, choice);
    const [win, lose] = side === "merge" ? [merge, keep] : [keep, merge];
    for (const f of MERGE_CHOICES[choice]) {
      // Blanks are filled from the other record, unless that would mix two different values.
      out[f] = win[f] ?? (conflict ? null : lose[f]) ?? null;
    }
  }

  // Don't lose the phone number that wasn't picked. A secondary number that only
  // repeats the main one is a free slot.
  if (normalizePhone(out.phoneSecondary as string | null) === normalizePhone(out.phone as string)) out.phoneSecondary = null;
  const kept = new Set([out.phone, out.phoneSecondary, out.whatsappNumber].map((p) => normalizePhone(p as string | null)));
  if (!out.phoneSecondary) {
    const spare = [keep.phone, merge.phone, keep.phoneSecondary, merge.phoneSecondary]
      .find((p) => normalizePhone(p) && !kept.has(normalizePhone(p)));
    if (spare) out.phoneSecondary = spare;
  }

  const notes = [keep.internalNotes?.trim(), merge.internalNotes?.trim()].filter(Boolean) as string[];
  return {
    ...out,
    internalNotes: [...new Set(notes)].join("\n\n") || null,
    tags:          [...new Set([...keep.tags, ...merge.tags])],
    isActive:      keep.isActive || merge.isActive,
    totalStays:    keep.totalStays + merge.totalStays,
    totalSpent:    keep.totalSpent.plus(merge.totalSpent),
    firstStayDate: earliest(keep.firstStayDate, merge.firstStayDate),
    lastStayDate:  latest(keep.lastStayDate, merge.lastStayDate),
  } as Prisma.TenantUncheckedUpdateInput;
}

export type MergeResult =
  | { ok: true; moved: { reservations: number; invoices: number; payments: number; returns: number } }
  | { ok: false; error: "same" | "not_found" };

/**
 * Move everything from `mergeId` to `keepId` in one transaction. The merged
 * record stays in the table, inactive and pointing at the kept one, and the
 * original values are saved in TenantMerge.
 */
export async function mergeTenantRecords(
  db: PrismaClient,
  args: { organizationId: string; keepId: string; mergeId: string; userId: string | null; selections?: MergeSelections },
): Promise<MergeResult> {
  const { organizationId, keepId, mergeId, userId, selections } = args;
  if (keepId === mergeId) return { ok: false, error: "same" };

  return db.$transaction(async (tx): Promise<MergeResult> => {
    // Lock both rows, always in the same order, so two merges can't cross and no
    // booking can be attached to the old record while it is being emptied.
    for (const id of [keepId, mergeId].sort()) {
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
    }
    const where = { organizationId, mergedIntoId: null };
    const keep  = await tx.tenant.findFirst({ where: { id: keepId, ...where } });
    const merge = await tx.tenant.findFirst({ where: { id: mergeId, ...where } });
    if (!keep || !merge) return { ok: false, error: "not_found" };

    const from = { where: { tenantId: mergeId }, select: { id: true } };
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    const moved = {
      reservations: ids(await tx.reservation.findMany(from)),
      invoices:     ids(await tx.invoice.findMany(from)),
      payments:     ids(await tx.payment.findMany(from)),
      returns:      ids(await tx.return.findMany(from)),
    };

    const move = { where: { tenantId: mergeId }, data: { tenantId: keepId } };
    await tx.reservation.updateMany(move);
    await tx.invoice.updateMany(move);
    await tx.payment.updateMany(move);
    await tx.return.updateMany(move);
    await tx.shareLink.updateMany({ where: { organizationId, docType: "ledger", docId: mergeId }, data: { docId: keepId } });
    // Records merged into this one earlier now point at the final record.
    await tx.tenant.updateMany({ where: { mergedIntoId: mergeId }, data: { mergedIntoId: keepId } });

    await tx.tenant.update({ where: { id: keepId }, data: resolveMergedFields(keep, merge, selections) });
    await tx.tenant.update({ where: { id: mergeId }, data: { isActive: false, mergedIntoId: keepId } });
    await tx.tenantMerge.create({
      data: {
        organizationId, keptTenantId: keepId, mergedTenantId: mergeId, mergedById: userId,
        snapshot: JSON.parse(JSON.stringify({ keptBefore: keep, mergedBefore: merge, moved })),
      },
    });

    return {
      ok: true,
      moved: {
        reservations: moved.reservations.length, invoices: moved.invoices.length,
        payments: moved.payments.length, returns: moved.returns.length,
      },
    };
  }, { maxWait: 10_000, timeout: 30_000 });
}
