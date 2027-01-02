"use server";

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasAccess } from "@/lib/access";
import { ID_DOCUMENT_BUCKET, isAllowedIdDocument, ownIdDocumentPath } from "@/lib/id-documents";
import { createAdminClient } from "@/utils/supabase/admin";

export type ActionResponse = { error?: string; success?: boolean; id?: string };

// ── Auth helper ───────────────────────────────────────────────────────────────

async function getActor() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const dbUser = await prisma.user.findUnique({
    where:  { id: user.id },
    select: { id: true, organizationId: true },
  });
  return dbUser?.organizationId ? dbUser : null;
}

// ── Field extractor ───────────────────────────────────────────────────────────

function parseTenantFields(fd: FormData) {
  const str  = (k: string) => (fd.get(k) as string | null)?.trim() || null;
  const req  = (k: string) => (fd.get(k) as string).trim();
  const date = (k: string) => { const v = str(k); return v ? new Date(v) : null; };
  const tags = (): string[] => {
    try { const v = fd.get("tags_json"); return v ? JSON.parse(v as string) : []; }
    catch { return []; }
  };
  return {
    firstName:               req("firstName"),
    lastName:                req("lastName"),
    fullNameArabic:          str("fullNameArabic"),
    gender:                  str("gender"),
    dateOfBirth:             date("dateOfBirth"),
    nationality:             str("nationality"),
    idType:                  str("idType") ?? "national_id",
    idNumber:                str("idNumber"),
    idExpiryDate:            date("idExpiryDate"),
    idDocumentFront:         str("idDocumentFront"),
    idDocumentBack:          str("idDocumentBack"),
    phone:                   req("phone"),
    phoneSecondary:          str("phoneSecondary"),
    whatsappNumber:          str("whatsappNumber"),
    email:                   str("email"),
    country:                 str("country"),
    city:                    str("city"),
    addressLine:             str("addressLine"),
    emergencyContactName:    str("emergencyContactName"),
    emergencyContactPhone:   str("emergencyContactPhone"),
    emergencyContactRelation:str("emergencyContactRelation"),
    tenantType:              str("tenantType") ?? "individual",
    source:                  str("source") ?? "walk_in",
    classification:          str("classification") ?? "regular",
    corporateName:           str("corporateName"),
    corporateContact:        str("corporateContact"),
    preferredFloor:          str("preferredFloor"),
    preferredUnitType:       str("preferredUnitType"),
    preferredPaymentMethod:  str("preferredPaymentMethod"),
    specialRequests:         str("specialRequests"),
    internalNotes:           str("internalNotes"),
    tags:                    tags(),
  };
}

/** Delete ID photos that were replaced or removed, unless another guest still uses them. */
async function removeUnusedIdDocuments(links: (string | null)[], organizationId: string) {
  for (const link of links) {
    const path = ownIdDocumentPath(link, organizationId);
    if (!path) continue;
    const used = await prisma.tenant.count({
      where: { organizationId, OR: [{ idDocumentFront: link }, { idDocumentBack: link }] },
    });
    if (used) continue;
    const { error } = await createAdminClient().storage.from(ID_DOCUMENT_BUCKET).remove([path]);
    if (error) console.error("[removeUnusedIdDocuments]", error);
  }
}

// ── CREATE ────────────────────────────────────────────────────────────────────

export async function createTenant(fd: FormData): Promise<ActionResponse> {
  const actor = await getActor();
  if (!actor) return { error: "Unauthorized" };
  if (!(await hasAccess("tenants", "CREATE"))) return { error: "forbidden" };

  const fields = parseTenantFields(fd);
  if (!fields.firstName || fields.firstName.length < 2) return { error: "First name must be at least 2 characters." };
  if (!fields.lastName  || fields.lastName.length < 2)  return { error: "Last name must be at least 2 characters." };
  if (!fields.phone)                                     return { error: "Phone is required." };
  if (!fields.idNumber)                                  return { error: "ID number is required." };
  if (!fields.nationality)                               return { error: "Nationality is required." };
  if (![fields.idDocumentFront, fields.idDocumentBack].every((v) => isAllowedIdDocument(v, actor.organizationId!)))
    return { error: "Invalid ID document." };

  // Duplicate id_number check within org
  if (fields.idNumber) {
    const dup = await prisma.tenant.findFirst({
      where: { organizationId: actor.organizationId!, idNumber: fields.idNumber, mergedIntoId: null },
      select: { id: true },
    });
    if (dup) return { error: "A tenant with this ID number already exists." };
  }

  const tenant = await prisma.tenant.create({
    data: {
      ...fields,
      nationalId:     fields.idNumber, // keep legacy field in sync
      organizationId: actor.organizationId!,
      createdById:    actor.id,
    },
  });

  revalidatePath("/dashboard/tenants");
  return { success: true, id: tenant.id };
}

// ── UPDATE ────────────────────────────────────────────────────────────────────

export async function updateTenant(fd: FormData): Promise<ActionResponse> {
  const actor = await getActor();
  if (!actor) return { error: "Unauthorized" };
  if (!(await hasAccess("tenants", "EDIT"))) return { error: "forbidden" };

  const id = (fd.get("id") as string)?.trim();
  const existing = await prisma.tenant.findUnique({
    where: { id }, select: { organizationId: true, idDocumentFront: true, idDocumentBack: true },
  });
  if (!existing || existing.organizationId !== actor.organizationId)
    return { error: "Unauthorized" };

  const fields = parseTenantFields(fd);
  if (!fields.firstName || fields.firstName.length < 2) return { error: "First name must be at least 2 characters." };
  if (!fields.lastName  || fields.lastName.length < 2)  return { error: "Last name must be at least 2 characters." };
  if (!fields.phone)                                     return { error: "Phone is required." };

  if (!isAllowedIdDocument(fields.idDocumentFront, existing.organizationId, existing.idDocumentFront) ||
      !isAllowedIdDocument(fields.idDocumentBack, existing.organizationId, existing.idDocumentBack))
    return { error: "Invalid ID document." };

  // Duplicate check (exclude self)
  if (fields.idNumber) {
    const dup = await prisma.tenant.findFirst({
      where: { organizationId: actor.organizationId!, idNumber: fields.idNumber, mergedIntoId: null, NOT: { id } },
      select: { id: true },
    });
    if (dup) return { error: "Another tenant with this ID number already exists." };
  }

  await prisma.tenant.update({
    where: { id },
    data:  { ...fields, nationalId: fields.idNumber ?? undefined },
  });
  await removeUnusedIdDocuments([existing.idDocumentFront, existing.idDocumentBack], existing.organizationId);

  revalidatePath("/dashboard/tenants");
  revalidatePath(`/dashboard/tenants/${id}`);
  return { success: true, id };
}

// ── QUICK UPDATE (inline edit from list) ─────────────────────────────────────

export async function quickUpdateTenant(fd: FormData): Promise<ActionResponse> {
  const actor = await getActor();
  if (!actor) return { error: "Unauthorized" };
  if (!(await hasAccess("tenants", "EDIT"))) return { error: "forbidden" };

  const id = (fd.get("id") as string)?.trim();
  if (!id) return { error: "Missing ID" };

  const existing = await prisma.tenant.findUnique({
    where: { id }, select: { organizationId: true },
  });
  if (!existing || existing.organizationId !== actor.organizationId)
    return { error: "Unauthorized" };

  const firstName      = (fd.get("firstName")      as string | null)?.trim() || null;
  const lastName       = (fd.get("lastName")       as string | null)?.trim() || null;
  const phone          = (fd.get("phone")          as string | null)?.trim() || null;
  const classification = (fd.get("classification") as string | null)?.trim() || null;

  await prisma.tenant.update({
    where: { id },
    data: {
      ...(firstName      ? { firstName }      : {}),
      ...(lastName       ? { lastName }       : {}),
      ...(phone          ? { phone }          : {}),
      ...(classification ? { classification } : {}),
    },
  });

  revalidatePath("/dashboard/tenants");
  return { success: true, id };
}
