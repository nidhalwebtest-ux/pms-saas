"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSessionAccess } from "@/lib/access";
import { canMergeTenants } from "@/lib/tenant-duplicates-server";
import {
  MERGE_CHOICE_KEYS, choiceValue, defaultSide, isConflict, mergeTenantRecords,
  type MergeChoice, type MergeSelections,
} from "@/lib/tenant-merge";

type Failure = { ok: false; error: "forbidden" | "not_found" | "same" | "failed" };

async function getMerger() {
  const access = await getSessionAccess();
  return access && canMergeTenants(access) ? access : null;
}

export interface MergeField {
  key: MergeChoice;
  keep: string;
  merge: string;
  defaultSide: "keep" | "merge";
}

/** The fields where the two records disagree, for the merge dialog. */
export async function getMergeFields(
  keepId: string, mergeId: string,
): Promise<{ ok: true; fields: MergeField[] } | Failure> {
  const access = await getMerger();
  if (!access) return { ok: false, error: "forbidden" };
  const rows = await prisma.tenant.findMany({
    where: { id: { in: [keepId, mergeId] }, organizationId: access.organizationId, mergedIntoId: null },
  });
  const keep = rows.find((r) => r.id === keepId), merge = rows.find((r) => r.id === mergeId);
  if (!keep || !merge || keep === merge) return { ok: false, error: "not_found" };

  return {
    ok: true,
    fields: MERGE_CHOICE_KEYS.filter((k) => isConflict(keep, merge, k)).map((key) => ({
      key,
      keep: choiceValue(keep, key)!,
      merge: choiceValue(merge, key)!,
      defaultSide: defaultSide(keep, merge, key),
    })),
  };
}

export async function mergeTenants(
  keepId: string, mergeId: string, selections: MergeSelections,
): Promise<{ ok: true } | Failure> {
  const access = await getMerger();
  if (!access) return { ok: false, error: "forbidden" };

  try {
    const res = await mergeTenantRecords(prisma, {
      organizationId: access.organizationId, keepId, mergeId, userId: access.userId, selections,
    });
    if (!res.ok) return res;
  } catch (e) {
    console.error("[mergeTenants]", e);
    return { ok: false, error: "failed" };
  }
  // Guest names appear on reservations, invoices, payments and dashboards.
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

/** Remember that two records are different people, so they stop being flagged. */
export async function markNotDuplicate(aId: string, bId: string): Promise<{ ok: true } | Failure> {
  const access = await getMerger();
  if (!access) return { ok: false, error: "forbidden" };
  if (aId === bId) return { ok: false, error: "same" };

  const organizationId = access.organizationId;
  const owned = await prisma.tenant.count({ where: { id: { in: [aId, bId] }, organizationId } });
  if (owned !== 2) return { ok: false, error: "not_found" };

  const [tenantAId, tenantBId] = [aId, bId].sort();
  await prisma.tenantNotDuplicate.upsert({
    where:  { tenantAId_tenantBId: { tenantAId, tenantBId } },
    create: { organizationId, tenantAId, tenantBId, createdById: access.userId },
    update: {},
  });
  revalidatePath("/dashboard/tenants", "layout");
  return { ok: true };
}
