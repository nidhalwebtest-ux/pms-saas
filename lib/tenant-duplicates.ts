/**
 * Duplicate-tenant detection. Pure functions, no database access: see
 * lib/tenant-duplicates-server.ts for the loaders.
 *
 * Two tenants match when they share an ID number, a phone number (any of their
 * three numbers), an email, or a name. Values are normalized first, so
 * "+968 9123 4567", "91234567" and "٩١٢٣٤٥٦٧" are the same phone, and
 * "Mohammed Al-Balushi" and "Muhammad Balushi" are the same name.
 */

export type DuplicateReason = "id" | "phone" | "email" | "name";
export const DUPLICATE_REASONS: DuplicateReason[] = ["id", "phone", "email", "name"];
export type DuplicateLevel = "high" | "medium" | "low";

export interface DuplicateCandidate {
  id: string;
  firstName: string;
  lastName: string;
  fullNameArabic?: string | null;
  tenantType?: string | null;
  corporateName?: string | null;
  idNumber?: string | null;
  nationalId?: string | null;
  phone?: string | null;
  phoneSecondary?: string | null;
  whatsappNumber?: string | null;
  email?: string | null;
}

export interface DuplicateMatch {
  reasons: DuplicateReason[];
  level: DuplicateLevel;
  /** False for a shared name whose ID numbers differ: probably two people. */
  warn: boolean;
}

export interface DuplicatePair extends DuplicateMatch {
  aId: string;
  bId: string;
}

/** A value shared by more tenants than this is a filler ("99999999"), not a person. */
export const MAX_SHARED = 20;

// ── Normalization ─────────────────────────────────────────────────────────────

const latinDigits = (s: string) =>
  s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
   .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

const isFiller = (s: string) => /^(.)\1*$/.test(s);

export function normalizePhone(raw?: string | null): string | null {
  let d = latinDigits(raw ?? "").replace(/\D/g, "").replace(/^00/, "");
  if (d.length === 11 && d.startsWith("968")) d = d.slice(3); // Oman is the default country
  return d.length < 7 || isFiller(d) ? null : d;
}

export function normalizeIdNumber(raw?: string | null): string | null {
  const s = latinDigits(raw ?? "").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  return s.length < 3 || isFiller(s) ? null : s;
}

export function normalizeEmail(raw?: string | null): string | null {
  const s = (raw ?? "").trim().toLowerCase();
  return s.includes("@") ? s : null;
}

const NAME_PARTICLES = new Set(["al", "el", "bin", "bint", "ibn", "بن", "بنت", "ابن", "ال"]);

/** Spelling-tolerant form of one Latin word: "mohammed", "muhamad" → "mhmd". */
function latinSkeleton(word: string): string {
  const single = word.replace(/(.)\1+/g, "$1");
  const inner = single.slice(1, -1).replace(/[aeiou]/g, "");
  const key = single[0] + inner + (single.length > 1 ? single.slice(-1) : "");
  // Short words lose too much ("said" and "saad" would both be "sd").
  return key.length < 3 ? single : key;
}

export function normalizeName(raw?: string | null): string | null {
  const words = (raw ?? "")
    .toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/ٱ/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/['’`]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !NAME_PARTICLES.has(w))
    .map((w) => (/^[a-z]+$/.test(w) ? latinSkeleton(w) : w.length > 4 ? w.replace(/^ال/, "") : w));
  // One word ("Ahmed") is too common to mean anything.
  return words.length < 2 ? null : words.sort().join(" ");
}

const isCompany = (t: DuplicateCandidate) =>
  (t.tenantType === "corporate" || t.tenantType === "government") && !!t.corporateName?.trim();

/** Company tenants are compared by company name, people by their own name. */
function nameKeys(t: DuplicateCandidate): string[] {
  if (isCompany(t)) return [`co:${t.corporateName!.trim().toLowerCase().replace(/\s+/g, " ")}`];
  return [normalizeName(`${t.firstName} ${t.lastName}`), normalizeName(t.fullNameArabic)]
    .filter((k): k is string => !!k);
}

function keysOf(t: DuplicateCandidate): Record<DuplicateReason, string[]> {
  const one = (v: string | null) => (v ? [v] : []);
  const phones = [t.phone, t.phoneSecondary, t.whatsappNumber].map(normalizePhone);
  return {
    id:    one(normalizeIdNumber(t.idNumber) ?? normalizeIdNumber(t.nationalId)),
    phone: [...new Set(phones.filter((p): p is string => !!p))],
    email: one(normalizeEmail(t.email)),
    name:  [...new Set(nameKeys(t))],
  };
}

// ── Matching ──────────────────────────────────────────────────────────────────

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const LEVEL_ORDER: Record<DuplicateLevel, number> = { high: 0, medium: 1, low: 2 };

/** Every duplicate pair, strongest first. `dismissed` holds pairKey() values to leave out. */
export function findDuplicatePairs(
  tenants: DuplicateCandidate[],
  dismissed: ReadonlySet<string> = new Set(),
): DuplicatePair[] {
  const keys = new Map(tenants.map((t) => [t.id, keysOf(t)]));
  const buckets = new Map<string, { reason: DuplicateReason; ids: string[] }>();
  for (const t of tenants) {
    for (const reason of DUPLICATE_REASONS) {
      for (const k of keys.get(t.id)![reason]) {
        const bk = `${reason}:${k}`;
        const b = buckets.get(bk);
        if (b) b.ids.push(t.id);
        else buckets.set(bk, { reason, ids: [t.id] });
      }
    }
  }

  const found = new Map<string, { aId: string; bId: string; reasons: Set<DuplicateReason> }>();
  for (const { reason, ids } of buckets.values()) {
    if (ids.length < 2 || ids.length > MAX_SHARED) continue;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = pairKey(ids[i], ids[j]);
        if (dismissed.has(key)) continue;
        const p = found.get(key);
        if (p) p.reasons.add(reason);
        else found.set(key, { aId: ids[i], bId: ids[j], reasons: new Set([reason]) });
      }
    }
  }

  return [...found.values()]
    .map(({ aId, bId, reasons: set }): DuplicatePair => {
      const reasons = DUPLICATE_REASONS.filter((r) => set.has(r));
      const nameOnly = reasons.length === 1 && reasons[0] === "name";
      const idA = keys.get(aId)!.id[0], idB = keys.get(bId)!.id[0];
      const level: DuplicateLevel =
        set.has("id") || reasons.length > 1 ? "high" : nameOnly ? "low" : "medium";
      return { aId, bId, reasons, level, warn: !(nameOnly && !!idA && !!idB && idA !== idB) };
    })
    .sort((x, y) => LEVEL_ORDER[x.level] - LEVEL_ORDER[y.level] || Number(y.warn) - Number(x.warn));
}

/** Matches for one tenant (saved, or still being typed) among the others. */
export function findMatchesFor(
  target: DuplicateCandidate,
  others: DuplicateCandidate[],
  dismissed: ReadonlySet<string> = new Set(),
): (DuplicateMatch & { id: string })[] {
  const all = [target, ...others.filter((o) => o.id !== target.id)];
  return findDuplicatePairs(all, dismissed)
    .filter((p) => p.aId === target.id || p.bId === target.id)
    .map(({ aId, bId, reasons, level, warn }) => ({ id: aId === target.id ? bId : aId, reasons, level, warn }));
}
