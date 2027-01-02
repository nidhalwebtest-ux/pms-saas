"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { prisma } from "@/lib/prisma";
import { hasAccess } from "@/lib/access";
import { deleteStamp, saveStamp } from "@/lib/company-stamp";

export type SaveOrgResult =
  | { ok: true }
  | { ok: false; error: string; field?: "name" | "stamp" };

export async function updateOrganization(
  formData: FormData,
): Promise<SaveOrgResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "unauthorized" };

  const dbUser = await prisma.user.findUnique({
    where:  { id: user.id },
    select: { role: true, organizationId: true },
  });
  if (!dbUser?.organizationId) return { ok: false, error: "no_org" };

  if (!(await hasAccess("organization", "EDIT"))) {
    return { ok: false, error: "forbidden" };
  }

  // ── Extract ────────────────────────────────────────────────────────────────
  const name     = (formData.get("name")     as string)?.trim();
  const phone    = (formData.get("phone")    as string)?.trim() || null;
  const address  = (formData.get("address")  as string)?.trim() || null;
  const city     = (formData.get("city")     as string)?.trim();
  const area     = (formData.get("area")     as string)?.trim() || null;
  const timezone = (formData.get("timezone") as string) || "Asia/Muscat";
  const currency = (formData.get("currency") as string) || "OMR";
  const logoFile = formData.get("logo") as File | null;
  const removeLogo = formData.get("removeLogo") === "1";

  // ── PDF / document customization ─────────────────────────────────────────────
  const rawBrand = (formData.get("pdfBrandColor") as string)?.trim() || "#185FA5";
  const pdfBrandColor = /^#[0-9a-fA-F]{6}$/.test(rawBrand) ? rawBrand : "#185FA5";
  const pdfFooterText   = (formData.get("pdfFooterText")   as string)?.trim() || null;
  const pdfFooterTextAr = (formData.get("pdfFooterTextAr") as string)?.trim() || null;
  const pdfPaperSize = (formData.get("pdfPaperSize") as string) === "Letter" ? "Letter" : "A4";
  const pdfShowLogo           = formData.get("pdfShowLogo") === "1";
  const pdfShowSignature      = formData.get("pdfShowSignature") === "1";
  const pdfShowPaymentHistory = formData.get("pdfShowPaymentHistory") === "1";
  const pdfShowNotes          = formData.get("pdfShowNotes") === "1";

  const text = (key: string) => (formData.get(key) as string | null)?.trim().replace(/\r\n/g, "\n") || null;
  const details = {
    nameAr: text("nameAr"),
    crNumber: text("crNumber"),
    pdfInvoiceTerms: text("pdfInvoiceTerms"),
    pdfInvoiceTermsAr: text("pdfInvoiceTermsAr"),
    pdfReservationTerms: text("pdfReservationTerms"),
    pdfReservationTermsAr: text("pdfReservationTermsAr"),
  };
  const stampFile = formData.get("stamp") as File | null;
  const removeStamp = formData.get("removeStamp") === "1";

  // ── Validation ─────────────────────────────────────────────────────────────
  if (!name) {
    return { ok: false, error: "name_required", field: "name" };
  }
  if (name.length > 100) {
    return { ok: false, error: "name_too_long", field: "name" };
  }
  if (!city) {
    return { ok: false, error: "city_required" };
  }

  // The form enforces the same limits, so this only stops hand-made requests.
  const { nameAr, crNumber, ...terms } = details;
  if ((nameAr?.length ?? 0) > 100 || (crNumber?.length ?? 0) > 30 || Object.values(terms).some((v) => (v?.length ?? 0) > 2000)) {
    return { ok: false, error: "generic" };
  }

  const dup = await prisma.organization.findFirst({
    where:  {
      name: { equals: name, mode: "insensitive" },
      NOT:  { id: dbUser.organizationId },
    },
    select: { id: true },
  });
  if (dup) {
    return { ok: false, error: "duplicate_name", field: "name" };
  }

  // ── Logo upload (or removal) ───────────────────────────────────────────────
  let logoUrl: string | null | undefined = undefined; // undefined = leave unchanged
  if (removeLogo) {
    logoUrl = null;
  } else if (logoFile && logoFile.size > 0) {
    try {
      const adminClient = createAdminClient();
      const ext  = logoFile.name.split(".").pop() ?? "png";
      const path = `logos/${user.id}/logo.${ext}`;
      const buffer = Buffer.from(await logoFile.arrayBuffer());
      const { error: uploadError } = await adminClient.storage
        .from("pms-media")
        .upload(path, buffer, { contentType: logoFile.type, upsert: true });
      if (!uploadError) {
        const { data: urlData } = adminClient.storage
          .from("pms-media")
          .getPublicUrl(path);
        logoUrl = urlData.publicUrl;
      }
    } catch (err) {
      console.error("[updateOrganization] logo upload failed:", err);
    }
  }

  // ── Stamp: saved as a new file; the old one is deleted once the change is stored ──
  const before = await prisma.organization.findUnique({ where: { id: dbUser.organizationId }, select: { pdfStampPath: true } });
  let stampPath: string | null | undefined = undefined; // undefined = leave unchanged
  if (stampFile && stampFile.size > 0) {
    stampPath = await saveStamp(dbUser.organizationId, stampFile);
    if (!stampPath) return { ok: false, error: "stamp_failed", field: "stamp" };
  } else if (removeStamp) {
    stampPath = null;
  }

  // ── Persist ────────────────────────────────────────────────────────────────
  try {
    await prisma.organization.update({
      where: { id: dbUser.organizationId },
      data: {
        name,
        phone,
        address,
        city,
        area,
        timezone,
        currency,
        ...(logoUrl !== undefined ? { logo: logoUrl } : {}),
        pdfBrandColor,
        pdfFooterText,
        pdfFooterTextAr,
        pdfPaperSize,
        pdfShowLogo,
        pdfShowSignature,
        pdfShowPaymentHistory,
        pdfShowNotes,
        ...details,
        ...(stampPath !== undefined ? { pdfStampPath: stampPath } : {}),
      },
    });
  } catch (err) {
    console.error("[updateOrganization] DB error:", err);
    if (stampPath) await deleteStamp(stampPath);
    return { ok: false, error: "generic" };
  }
  if (stampPath !== undefined && before?.pdfStampPath) await deleteStamp(before.pdfStampPath);

  revalidatePath("/dashboard", "layout");
  revalidatePath("/dashboard/settings/organization");
  return { ok: true };
}
