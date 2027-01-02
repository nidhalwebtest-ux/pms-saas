/**
 * Invoice lines are stored with an English description built by
 * lib/invoice-engine.ts ("A-204 — Default rate (2026-06-27 – 2026-06-30)").
 * This splits that text so a document can show the unit, the rate name and
 * dates in the reader's language. Anything it does not recognise is returned
 * unchanged in `text`.
 */
export interface ParsedLineItem {
  unit: string | null;
  text: string | null;
  /** Rate name; null = the unit's standard rate. Only set together with from/to. */
  rateName?: string | null;
  from?: string;
  to?: string;
}

export function parseLineItem(description: string, unitName: string | null): ParsedLineItem {
  let rest = description.trim();
  if (unitName) {
    for (const sep of [" — ", " - ", ": "]) {
      if (rest.startsWith(unitName + sep)) { rest = rest.slice(unitName.length + sep.length).trim(); break; }
    }
    if (rest === unitName) rest = "";
  }
  const m = /^(.+?) rate \((\d{4}-\d{2}-\d{2}) – (\d{4}-\d{2}-\d{2})\)$/.exec(rest);
  if (m) return { unit: unitName, text: null, rateName: m[1] === "Default" ? null : m[1], from: m[2], to: m[3] };
  return { unit: unitName, text: rest || null };
}
