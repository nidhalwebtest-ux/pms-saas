import { NextRequest, NextResponse } from "next/server";
import { getSessionAccess } from "@/lib/access";
import { tenantDisplayName } from "@/lib/tenant-display";
import { findMatchesFor } from "@/lib/tenant-duplicates";
import { loadDuplicateData } from "@/lib/tenant-duplicates-server";

/**
 * POST /api/tenants/check-duplicate
 * Existing tenants that look like the one being typed into the form. POST keeps
 * guest details out of URLs and server logs.
 */
export async function POST(req: NextRequest) {
  const access = await getSessionAccess();
  if (!access) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  if (!access.canView("tenants")) return NextResponse.json({ success: false, error: "forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const str = (k: string) => (typeof body?.[k] === "string" ? (body[k] as string).trim().slice(0, 200) : "");

  const { tenants } = await loadDuplicateData(access.organizationId);
  const byId = new Map(tenants.map((t) => [t.id, t]));
  const matches = findMatchesFor(
    {
      id: "new", firstName: str("firstName"), lastName: str("lastName"),
      idNumber: str("idNumber"), phone: str("phone"), whatsappNumber: str("whatsappNumber"), email: str("email"),
    },
    tenants,
  )
    .filter((m) => m.warn)
    .slice(0, 5)
    .map((m) => {
      const t = byId.get(m.id)!;
      return { id: t.id, name: tenantDisplayName(t), phone: t.phone ?? null, reasons: m.reasons };
    });

  return NextResponse.json({ success: true, data: { matches } });
}
