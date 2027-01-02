import { pdfFontFaceCss, PDF_FONT_STACK } from "../fonts";
import type { PdfBranding } from "../branding";

/**
 * The single stylesheet of every PDF document. Routes compose the blocks in
 * this folder and add no CSS of their own, so all documents look like one set.
 *
 * Layout uses logical properties (start/end), so the Arabic version mirrors
 * itself. Page furniture (company, document number, page numbers) lives in @page
 * margin boxes: unlike Chromium's footerTemplate, those use the embedded fonts.
 */
export type PdfPaper = "A4" | "Letter" | "A5";

export interface PdfStyleOptions {
  dir: "ltr" | "rtl";
  brand: PdfBranding;
  paper?: PdfPaper;
  landscape?: boolean;
  /** Printed at the bottom of every page, e.g. "Company · INV-2026-00087". */
  runningFooter: string;
}

const PAPER_MM: Record<PdfPaper, [width: number, height: number]> = { A4: [210, 297], Letter: [215.9, 279.4], A5: [148, 210] };

/** A CSS string literal that is also safe inside a <style> element. */
function cssString(s: string): string {
  return `"${s.replace(/[\\"<>\n\r]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
}

export function buildPdfStyles(opts: PdfStyleOptions): string {
  const { dir, brand, landscape = false } = opts;
  const paper = opts.paper ?? brand.paperSize;
  const small = paper === "A5";
  const [w, h] = landscape ? [PAPER_MM[paper][1], PAPER_MM[paper][0]] : PAPER_MM[paper];
  const side = small ? 11 : 15;
  const top = small ? 10 : 13;
  const bottom = small ? 13 : 16;
  const [startBox, endBox] = dir === "rtl" ? ["right", "left"] : ["left", "right"];
  const margin = `font-family:${PDF_FONT_STACK};font-size:${small ? 7.5 : 8}px;color:#6b7280;vertical-align:top;padding-top:2.5mm;border-top:.5px solid #d1d5db;`;

  return `
  ${pdfFontFaceCss()}
  :root { --brand:${brand.brandColor}; --on-brand:${brand.onBrand}; --brand-text:${brand.brandText};
    --tint:color-mix(in srgb, ${brand.brandColor} 6%, white); --ink:#111827; --text:#374151; --muted:#6b7280; --line:#e5e7eb; }

  @page {
    size:${w}mm ${h}mm; margin:${top}mm ${side}mm ${bottom}mm;
    @bottom-${startBox} { content:${cssString(opts.runningFooter)}; direction:${dir}; text-align:start; width:82%; white-space:nowrap; ${margin} }
    @bottom-${endBox} { content:counter(page) " / " counter(pages); direction:ltr; text-align:${endBox}; ${margin} }
  }

  * { box-sizing:border-box; margin:0; padding:0; }
  html { -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  body { font-family:${PDF_FONT_STACK}; font-size:${small ? 10 : 11}px; line-height:1.5; color:var(--text); background:#fff; direction:${dir}; }
  td.end, .totals .val { font-variant-numeric:tabular-nums; }
  .ltr { direction:ltr; unicode-bidi:isolate; white-space:nowrap; }
  strong { color:var(--ink); font-weight:700; }
  .sub { color:var(--muted); font-size:.91em; }

  /* One page tall at least, so the closing block rests at the foot of a short document. */
  .page { display:flex; flex-direction:column; min-height:${h - top - bottom - 1}mm; }
  .page > * { flex:none; }
  .closing { margin-top:auto; padding-top:${small ? 12 : 14}px; padding-bottom:${small ? 6 : 8}px; break-inside:avoid; }

  /* Letterhead */
  .head { display:flex; justify-content:space-between; align-items:flex-start; gap:24px; padding-bottom:${small ? 10 : 14}px; border-bottom:2px solid var(--brand); }
  .org { display:flex; gap:12px; align-items:flex-start; min-width:0; }
  .org img { height:${small ? 38 : 50}px; max-width:${small ? 110 : 160}px; object-fit:contain; flex:none; }
  .org-name { font-size:${small ? 13 : 15}px; font-weight:700; color:var(--ink); line-height:1.3; margin-bottom:2px; }
  .org-name-b { font-size:${small ? 11 : 12.5}px; color:var(--text); line-height:1.4; margin-bottom:2px; }
  .org-line { font-size:${small ? 8.5 : 9.5}px; color:var(--muted); line-height:1.55; }
  .title { text-align:end; flex:none; max-width:50%; }
  .title .a { display:block; font-size:${small ? 17 : 22}px; font-weight:700; line-height:1.2; color:var(--brand-text); }
  .title .b { display:block; font-size:${small ? 11 : 13}px; line-height:1.5; color:var(--muted); }
  .pill { display:inline-block; margin-top:6px; padding:2px 10px; border-radius:99px; font-size:${small ? 8.5 : 9.5}px; font-weight:600; border:1px solid currentColor; }
  .pill.success { color:#15803d; background:#f0fdf4; } .pill.danger { color:#b91c1c; background:#fef2f2; }
  .pill.warning { color:#b45309; background:#fffbeb; } .pill.info { color:#1d4ed8; background:#eff6ff; } .pill.neutral { color:#4b5563; background:#f9fafb; }

  /* Labels: reader's language, then the other one */
  .lbl { font-size:${small ? 8.5 : 9}px; color:var(--muted); line-height:1.5; }
  .lbl .b::before { content:" / "; }

  /* Key facts under the letterhead */
  .facts { display:grid; grid-auto-flow:column; grid-auto-columns:1fr; background:var(--tint); margin-top:${small ? 10 : 14}px; border-radius:4px; break-inside:avoid; }
  .fact { padding:${small ? "7px 10px" : "9px 14px"}; min-width:0; border-inline-start:1px solid #fff; }
  .fact:first-child { border-inline-start:0; }
  .fact .val { font-weight:600; color:var(--ink); font-size:${small ? 10.5 : 12}px; }
  .fact .val.big { font-size:${small ? 14 : 15}px; font-weight:700; }

  .sec { margin-top:${small ? 13 : 16}px; }
  .sec-title { font-size:${small ? 10 : 11}px; font-weight:700; color:var(--ink); margin-bottom:5px; break-after:avoid; }
  .sec-title .b { font-weight:400; color:var(--muted); margin-inline-start:6px; }

  /* Two side-by-side panels of label/value rows */
  .cols { display:grid; grid-template-columns:1fr 1fr; gap:${small ? 16 : 28}px; }
  .cols > .sec { min-width:0; }
  .who { font-size:${small ? 12 : 13}px; font-weight:700; color:var(--ink); line-height:1.4; }
  .kv { display:grid; grid-template-columns:${small ? 88 : 128}px minmax(0,1fr); gap:10px; padding:1px 0; break-inside:avoid; }
  .kv .val { color:var(--ink); overflow-wrap:anywhere; }
  .kv .lbl { padding-top:1px; }
  .who-block { margin-bottom:4px; }

  /* Tables */
  table { width:100%; border-collapse:collapse; }
  thead { display:table-header-group; }
  tr { break-inside:avoid; }
  th { padding:6px 8px; text-align:start; vertical-align:bottom; font-weight:400; background:var(--tint); border-bottom:1.5px solid var(--brand); }
  th .a { display:block; font-size:${small ? 9 : 10}px; font-weight:600; color:var(--ink); line-height:1.4; }
  th .b { display:block; font-size:${small ? 8 : 8.5}px; color:var(--muted); line-height:1.4; }
  td { padding:${small ? 5 : 5.5}px 8px; vertical-align:top; border-bottom:1px solid var(--line); overflow-wrap:anywhere; }
  td.end, th.end { text-align:end; }
  td.end { white-space:nowrap; }
  table.dense td { padding-top:4.5px; padding-bottom:4.5px; font-size:10px; }
  tr.total td { font-weight:700; color:var(--ink); border-top:1.5px solid var(--brand); border-bottom:0; background:var(--tint); }
  tr.opening td { color:var(--muted); }
  td.empty { text-align:center; color:var(--muted); padding:22px 8px; }

  /* Amount in words and notes beside the totals */
  .summary { display:grid; grid-template-columns:minmax(0,1fr) ${small ? 190 : 320}px; gap:${small ? 18 : 28}px; margin-top:${small ? 10 : 14}px; break-inside:avoid; }
  .totals .row { display:flex; justify-content:space-between; gap:12px; padding:2px 8px; }
  .totals .row .val { white-space:nowrap; color:var(--ink); }
  .totals .row .lbl { font-size:${small ? 9 : 10}px; color:var(--text); }
  .totals .row .lbl .b { color:var(--muted); }
  .totals .row.grand { border-top:1px solid #9ca3af; margin-top:3px; padding-top:6px; }
  .totals .row.grand .val, .totals .row.grand .a { font-weight:700; color:var(--ink); font-size:${small ? 11 : 12.5}px; }
  .totals .row.due { margin-top:6px; padding:8px; border-radius:4px; background:var(--brand); align-items:center; }
  .totals .row.due .lbl, .totals .row.due .lbl .b, .totals .row.due .val { color:var(--on-brand); }
  .totals .row.due .a { font-weight:700; }
  .totals .row.due .val { font-size:${small ? 13 : 15}px; font-weight:700; }
  .words { border-inline-start:2px solid var(--brand); padding-inline-start:10px; }
  .words p { color:var(--ink); line-height:1.55; }
  .words p + p { color:var(--muted); }
  .note { margin-top:12px; white-space:pre-line; }
  .summary .note:first-child { margin-top:0; }
  .alert { margin-top:16px; padding:9px 12px; border:1px solid #fecaca; border-radius:4px; background:#fef2f2; color:#991b1b; break-inside:avoid; }
  .alert .lbl { color:#991b1b; }

  .terms { font-size:${small ? 8.5 : 9}px; line-height:1.6; color:var(--text); }
  .terms > div { white-space:pre-line; overflow-wrap:anywhere; }
  .terms.two { display:grid; grid-template-columns:1fr 1fr; gap:${small ? 16 : 28}px; }

  /* Approval steps */
  .steps { display:grid; grid-auto-flow:column; grid-auto-columns:1fr; gap:14px; }
  .step { border-top:2px solid var(--line); padding-top:7px; }
  .step.done { border-color:#15803d; } .step.rejected { border-color:#b91c1c; }
  .step .a { font-weight:600; color:var(--ink); }

  /* Signatures and the last words of the document */
  .signs { display:flex; justify-content:space-between; gap:40px; }
  .sign { flex:0 1 ${small ? 200 : 240}px; padding-top:${small ? 30 : 40}px; }
  .signs.stamped { align-items:flex-end; }
  .signs.stamped .sign { position:relative; padding-top:${small ? 56 : 80}px; }
  .sign img { position:absolute; bottom:${small ? 14 : 16}px; inset-inline-start:50%; transform:translateX(${dir === "rtl" ? "50%" : "-50%"}); height:${small ? 62 : 86}px; max-width:90%; object-fit:contain; mix-blend-mode:multiply; }
  .sign .line { border-top:1px solid #6b7280; padding-top:5px; white-space:nowrap; }
  .sign .who-name { color:var(--ink); min-height:1.5em; }
  .thanks { margin-top:${small ? 12 : 14}px; text-align:center; color:var(--text); }
  .thanks .b { color:var(--muted); margin-inline-start:10px; }

  .watermark { position:fixed; inset:0; display:flex; align-items:center; justify-content:center; z-index:10; }
  .watermark span { transform:rotate(-28deg); font-size:${small ? 70 : 104}px; font-weight:700; line-height:1.15; color:#6b7280; opacity:.13; text-align:center; }
`;
}
