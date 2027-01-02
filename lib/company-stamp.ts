import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/utils/supabase/admin";
import { stampMimeType } from "@/lib/company-stamp-type";

/**
 * A company's stamp or signature image, printed on its PDFs. Kept in a private
 * bucket and only ever sent out embedded: a public link would let anyone copy it.
 */
const BUCKET = "company-stamps";
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** Stores the image and returns its path, or null if it is not an allowed image or storage failed. */
export async function saveStamp(organizationId: string, file: File): Promise<string | null> {
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = stampMimeType(bytes);
  if (!type) return null;
  const path = `${organizationId}/${randomUUID()}.${EXT[type]}`;
  const { error } = await createAdminClient().storage.from(BUCKET).upload(path, bytes, { contentType: type });
  if (error) console.error("[company-stamp] upload failed:", error.message);
  return error ? null : path;
}

export async function deleteStamp(path: string): Promise<void> {
  const { error } = await createAdminClient().storage.from(BUCKET).remove([path]);
  if (error) console.error("[company-stamp] delete failed:", error.message);
}

/** The image as a data URI, or null: a missing stamp must never stop a document. */
export async function loadStamp(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  try {
    const { data, error } = await createAdminClient().storage.from(BUCKET).download(path);
    if (error || !data) throw error ?? new Error("empty");
    const bytes = Buffer.from(await data.arrayBuffer());
    const type = stampMimeType(bytes);
    return type ? `data:${type};base64,${bytes.toString("base64")}` : null;
  } catch (err) {
    console.error("[company-stamp] load failed:", err);
    return null;
  }
}
