"use server";

import { randomUUID } from "node:crypto";
import { getSessionAccess } from "@/lib/access";
import {
  ID_DOCUMENT_BUCKET, ID_DOCUMENT_MAX_BYTES, ID_DOCUMENT_TYPES, idDocumentLink,
} from "@/lib/id-documents";
import { createAdminClient } from "@/utils/supabase/admin";

export type IdUploadTicket =
  | { ok: true; bucket: string; path: string; token: string; link: string }
  | { ok: false; error: "forbidden" | "type" | "size" | "failed" };

/**
 * One-time upload permission for a guest ID photo. The browser sends the file straight to the
 * private bucket (phone photos are too big for a server action); the bucket itself enforces the
 * size and type limits again.
 */
export async function createIdDocumentUpload(file: { type: string; size: number }): Promise<IdUploadTicket> {
  const access = await getSessionAccess();
  if (!access || !(access.canCreate("tenants") || access.canEdit("tenants"))) return { ok: false, error: "forbidden" };

  const ext = Object.hasOwn(ID_DOCUMENT_TYPES, file.type) ? ID_DOCUMENT_TYPES[file.type] : null;
  if (!ext) return { ok: false, error: "type" };
  if (!(file.size > 0 && file.size <= ID_DOCUMENT_MAX_BYTES)) return { ok: false, error: "size" };

  const fileName = `${randomUUID()}.${ext}`;
  const path = `${access.organizationId}/${fileName}`;
  const { data, error } = await createAdminClient().storage.from(ID_DOCUMENT_BUCKET).createSignedUploadUrl(path);
  if (error || !data) {
    console.error("[createIdDocumentUpload]", error);
    return { ok: false, error: "failed" };
  }
  return { ok: true, bucket: ID_DOCUMENT_BUCKET, path, token: data.token, link: idDocumentLink(access.organizationId, fileName) };
}
