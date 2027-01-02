/**
 * Turns a tenant API request body into the values that may be saved.
 *
 * Only the fields listed here are ever read. Everything else in the body is
 * ignored: organizationId, id, createdById, mergedIntoId, the stay totals, and
 * nested relation writes such as `reservations: { connect: … }`, any of which
 * could otherwise reach another company's data.
 */
import { isAllowedIdDocument } from "@/lib/id-documents";

const REQUIRED_TEXT = ["firstName", "lastName", "phone", "tenantType", "source", "classification"] as const;
const OPTIONAL_TEXT = [
  "fullNameArabic", "gender", "nationality", "idType", "idNumber", "email", "phoneSecondary", "whatsappNumber",
  "country", "city", "addressLine", "emergencyContactName", "emergencyContactPhone", "emergencyContactRelation",
  "corporateName", "corporateContact", "preferredFloor", "preferredUnitType", "preferredPaymentMethod",
  "specialRequests", "internalNotes",
] as const;
const DATES = ["dateOfBirth", "idExpiryDate"] as const;
const ID_PHOTOS = ["idDocumentFront", "idDocumentBack"] as const;

type Key<T extends readonly string[]> = T[number];
export type TenantInput =
  & Partial<Record<Key<typeof REQUIRED_TEXT>, string>>
  & Partial<Record<Key<typeof OPTIONAL_TEXT> | Key<typeof ID_PHOTOS> | "nationalId", string | null>>
  & Partial<Record<Key<typeof DATES>, Date | null>>
  & { tags?: string[] };

/** Fields missing from the body are left out of the result, so an update doesn't touch them. */
export function parseTenantInput(
  body: unknown,
  organizationId: string,
  current?: { idDocumentFront: string | null; idDocumentBack: string | null },
): { ok: true; data: TenantInput } | { ok: false; field: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, field: "body" };
  const b = body as Record<string, unknown>;
  const data: TenantInput = {};

  for (const k of REQUIRED_TEXT) {
    if (b[k] === undefined) continue;
    const v = typeof b[k] === "string" ? (b[k] as string).trim() : "";
    if (!v) return { ok: false, field: k };
    data[k] = v;
  }
  for (const k of OPTIONAL_TEXT) {
    const v = b[k];
    if (v === undefined) continue;
    if (v !== null && typeof v !== "string") return { ok: false, field: k };
    data[k] = v?.trim() || null;
  }
  for (const k of DATES) {
    const v = b[k];
    if (v === undefined) continue;
    if (v === null || v === "") { data[k] = null; continue; }
    const d = typeof v === "string" ? new Date(v) : null;
    if (!d || Number.isNaN(d.getTime())) return { ok: false, field: k };
    data[k] = d;
  }
  for (const k of ID_PHOTOS) {
    const v = b[k];
    if (v === undefined) continue;
    if (v !== null && typeof v !== "string") return { ok: false, field: k };
    const link = v || null;
    if (!isAllowedIdDocument(link, organizationId, current?.[k])) return { ok: false, field: k };
    data[k] = link;
  }
  if (b.tags !== undefined) {
    if (!Array.isArray(b.tags) || !b.tags.every((t) => typeof t === "string")) return { ok: false, field: "tags" };
    data.tags = b.tags as string[];
  }
  if (data.idNumber !== undefined) data.nationalId = data.idNumber; // keep the legacy field in sync
  return { ok: true, data };
}
