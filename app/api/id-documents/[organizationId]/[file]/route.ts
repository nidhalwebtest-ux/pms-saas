import { NextRequest, NextResponse } from "next/server";
import { getSessionAccess } from "@/lib/access";
import { ID_DOCUMENT_BUCKET, idDocumentPath } from "@/lib/id-documents";
import { createAdminClient } from "@/utils/supabase/admin";

const LINK_SECONDS = 60;
const noStore = { "Cache-Control": "private, no-store" };

/** GET: open a guest ID photo. Same company + "tenants" view permission only. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ organizationId: string; file: string }> },
) {
  const access = await getSessionAccess();
  if (!access) return NextResponse.json({ success: false, error: "unauthorized" }, { status: 401, headers: noStore });
  if (!access.canView("tenants")) return NextResponse.json({ success: false, error: "forbidden" }, { status: 403, headers: noStore });

  const { organizationId, file } = await params;
  // Another company's file answers exactly like one that doesn't exist.
  const path = organizationId === access.organizationId ? idDocumentPath(organizationId, file) : null;
  const signed = path
    ? await createAdminClient().storage.from(ID_DOCUMENT_BUCKET).createSignedUrl(path, LINK_SECONDS)
    : null;
  if (!signed?.data) return NextResponse.json({ success: false, error: "not_found" }, { status: 404, headers: noStore });

  return NextResponse.redirect(signed.data.signedUrl, { status: 302, headers: noStore });
}
