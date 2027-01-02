export const STAMP_MAX_BYTES = 1024 * 1024;

/** The real type of an uploaded stamp, read from its content (not its name), or null if not allowed. */
export function stampMimeType(b: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  if (b.length === 0 || b.length > STAMP_MAX_BYTES) return null;
  const at = (i: number, ...bytes: number[]) => bytes.every((x, n) => b[i + n] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}
