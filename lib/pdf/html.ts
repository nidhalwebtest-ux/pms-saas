/** Escapes a value for safe interpolation into a PDF template's HTML string. */
export function escHtml(s: unknown): string {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

/** 2457.992 → "2,457.992". Always 3 decimals (baisa); a minus sign for negatives. */
export function formatAmount(n: number): string {
  const [whole, dec] = Math.abs(n).toFixed(3).split(".");
  const text = `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${dec}`;
  return n < 0 && Number(text.replace(/,/g, "")) !== 0 ? `−${text}` : text;
}

/** Left-to-right run (numbers, codes, phones, emails) that stays intact inside Arabic text. */
export function ltr(s: unknown): string {
  return `<span class="ltr">${escHtml(s)}</span>`;
}

/** Text typed by people (names, notes, descriptions): kept in its own reading order inside the other language. */
export function txt(s: unknown): string {
  return `<bdi>${escHtml(s)}</bdi>`;
}

/** An amount as a left-to-right run, without a currency. */
export function amountHtml(n: number): string {
  return ltr(formatAmount(n));
}
