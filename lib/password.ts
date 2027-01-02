/** Password rules for accounts created or reset by the company, and for the person's own new password. */
export const PASSWORD_RULES = [
  { key: "minLength", test: (p: string) => p.length >= 8 },
  { key: "uppercase", test: (p: string) => /[A-Z]/.test(p) },
  { key: "number", test: (p: string) => /[0-9]/.test(p) },
  { key: "special", test: (p: string) => /[^A-Za-z0-9]/.test(p) },
] as const;

const MAX_BYTES = 72; // the sign-in service refuses longer ones

export type PasswordProblem = "passwordWeak" | "passwordTooLong" | "passwordsMismatch";

export function passwordProblem(password: unknown, confirm: unknown): PasswordProblem | null {
  if (typeof password !== "string" || PASSWORD_RULES.some((r) => !r.test(password))) return "passwordWeak";
  if (new TextEncoder().encode(password).length > MAX_BYTES) return "passwordTooLong";
  return password === confirm ? null : "passwordsMismatch";
}

/** A random password that meets the rules, without characters that are easy to confuse (0/O, 1/l/I). */
export function generatePassword(length = 12): string {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "@#%+=?!"];
  const all = sets.join("");
  // Rejection sampling: every character equally likely.
  const pick = (n: number) => {
    const limit = 256 - (256 % n), b = new Uint8Array(1);
    do crypto.getRandomValues(b); while (b[0] >= limit);
    return b[0] % n;
  };
  const out = Array.from({ length }, (_, i) => { const s = sets[i] ?? all; return s[pick(s.length)]; });
  for (let i = out.length - 1; i > 0; i--) { const j = pick(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join("");
}

/** Set on the login (not the database) when the person must choose their own password first. */
export const MUST_CHANGE = "must_change_password";
export const mustChangePassword = (user: { app_metadata?: Record<string, unknown> } | null) => user?.app_metadata?.[MUST_CHANGE] === true;
