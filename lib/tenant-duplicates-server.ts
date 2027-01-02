import { cache } from "react";
import { prisma } from "@/lib/prisma";
import type { SessionAccess } from "@/lib/access";
import { pairKey, type DuplicateCandidate } from "@/lib/tenant-duplicates";

/** Merging can't be undone from the app, so it is limited to owners and managers. */
export function canMergeTenants(access: SessionAccess): boolean {
  return access.isOwner ||
    ((access.roleKey ?? access.role) === "MANAGER" && access.can("tenants", "FULL"));
}

/** The organization's tenants (merged ones left out) and its "not a duplicate" pairs. */
export const loadDuplicateData = cache(async (organizationId: string): Promise<{
  tenants: DuplicateCandidate[];
  dismissed: Set<string>;
}> => {
  const [tenants, pairs] = await Promise.all([
    prisma.tenant.findMany({
      where: { organizationId, mergedIntoId: null },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, firstName: true, lastName: true, fullNameArabic: true, tenantType: true, corporateName: true,
        idNumber: true, nationalId: true, phone: true, phoneSecondary: true, whatsappNumber: true, email: true,
      },
    }),
    prisma.tenantNotDuplicate.findMany({ where: { organizationId }, select: { tenantAId: true, tenantBId: true } }),
  ]);
  return { tenants, dismissed: new Set(pairs.map((p) => pairKey(p.tenantAId, p.tenantBId))) };
});
