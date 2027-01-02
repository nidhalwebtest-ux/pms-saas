import { escHtml } from "../html";
import type { Bi, PdfI18n } from "@/lib/pdf-i18n";

export interface PdfTableColumn {
  header: Bi;
  width?: string;
  /** Use "end" for amounts and quantities. Default "start". */
  align?: "start" | "end";
}

/** Cell HTML, already escaped by the caller. Use the object form to merge columns. */
export type PdfTableCell = string | { html: string; colSpan: number };

export interface PdfTableRow {
  cells: PdfTableCell[];
  /** total = closing row (printed once, after the last row); opening = muted first row. */
  kind?: "total" | "opening";
}

export interface PdfTableOptions {
  columns: PdfTableColumn[];
  rows: PdfTableRow[];
  /** Shown when there are no rows. */
  empty?: string;
  /** Tighter rows for long statements. */
  dense?: boolean;
}

/** A ruled table whose header repeats on every page it runs over. */
export function renderTable(i18n: PdfI18n, { columns, rows, empty, dense }: PdfTableOptions): string {
  const cls = (i: number) => (columns[i]?.align === "end" ? ' class="end"' : "");
  const head = columns.map((c, i) =>
    `<th${cls(i)}${c.width ? ` style="width:${c.width}"` : ""}><span class="a">${escHtml(c.header.a)}</span><span class="b" lang="${i18n.otherLocale}"><bdi>${escHtml(c.header.b)}</bdi></span></th>`,
  ).join("");
  const body = rows.map((row) => {
    let i = 0;
    const cells = row.cells.map((cell) => {
      const span = typeof cell === "string" ? 1 : cell.colSpan;
      const at = i;
      i += span;
      return typeof cell === "string" ? `<td${cls(at)}>${cell}</td>` : `<td${cls(at)} colspan="${span}">${cell.html}</td>`;
    }).join("");
    return `<tr${row.kind ? ` class="${row.kind}"` : ""}>${cells}</tr>`;
  }).join("") || `<tr><td class="empty" colspan="${columns.length}">${escHtml(empty ?? "—")}</td></tr>`;
  return `<table${dense ? ' class="dense"' : ""}><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
