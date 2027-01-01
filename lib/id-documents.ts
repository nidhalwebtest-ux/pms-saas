/**
 * Guest ID photos live in a PRIVATE bucket. The Tenant row stores an app link
 * (/api/id-documents/{organizationId}/{file}), never a storage URL: that route checks the
 * login, the company and the "tenants" permission, then hands out a one-minute link.
 * Pure helpers, safe to import from client components.
 */
export const ID_DOCUMENT_BUCKET = "guest-ids";
export const ID_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export const ID_DOCUMENT_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
};

const LINK_PREFIX = "/api/id-documents/";
const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;
const FILE_NAME = /^[0-9a-f-]{36}\.(jpg|png|webp|heic|heif|pdf)$/;

export function idDocumentLink(organizationId: string, fileName: string): string {
  return `${LINK_PREFIX}${organizationId}/${fileName}`;
}

/** Storage path for an organization + file name, or null when either is malformed. */
export function idDocumentPath(organizationId: string, fileName: string): string | null {
  return ORG_ID.test(organizationId) && FILE_NAME.test(fileName) ? `${organizationId}/${fileName}` : null;
}

/** Storage path behind a saved link, only when it belongs to this organization. */
export function ownIdDocumentPath(link: string | null | undefined, organizationId: string): string | null {
  if (!link?.startsWith(LINK_PREFIX)) return null;
  const [org, file, ...rest] = link.slice(LINK_PREFIX.length).split("/");
  return rest.length === 0 && org === organizationId && file ? idDocumentPath(org, file) : null;
}

/** A submitted value may be empty, unchanged, or a link to this organization's own file. */
export function isAllowedIdDocument(
  value: string | null, organizationId: string, current?: string | null,
): boolean {
  return value === null || value === (current ?? null) || ownIdDocumentPath(value, organizationId) !== null;
}

export function isPdfDocument(link: string): boolean {
  return /\.pdf$/i.test(link);
}
