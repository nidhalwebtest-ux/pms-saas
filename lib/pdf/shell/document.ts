import { escHtml } from "../html";
import { htmlToPdf } from "../render";
import type { PdfBranding } from "../branding";
import type { Bi, PdfI18n } from "@/lib/pdf-i18n";
import { orgName } from "./blocks";
import { buildPdfStyles, type PdfPaper } from "./style";

export interface PdfDocumentOptions {
  i18n: PdfI18n;
  brand: PdfBranding;
  /** Document number or name; shown in the viewer's tab and at the foot of every page. */
  title: string;
  /** Blocks in order, letterhead to closing. */
  body: string[];
  /** Overrides the paper size in settings (receipts are A5). */
  paper?: PdfPaper;
  landscape?: boolean;
  /** Large faint text across every page: drafts and cancelled documents. */
  watermark?: Bi;
  /** More text for the foot of every page, e.g. the print date. */
  footerNote?: string;
}

export function renderPdfDocument({ i18n, brand, title, body, paper, landscape, watermark, footerNote }: PdfDocumentOptions): string {
  const runningFooter = [orgName(brand, i18n.locale), title, footerNote].filter(Boolean).join("  ·  ");
  return `<!DOCTYPE html>
<html lang="${i18n.locale}" dir="${i18n.dir}">
<head>
<meta charset="utf-8"/>
<title>${escHtml([title, orgName(brand, i18n.locale)].filter(Boolean).join(" · "))}</title>
<style>${buildPdfStyles({ dir: i18n.dir, brand, paper, landscape, runningFooter })}</style>
</head>
<body>
${watermark ? `<div class="watermark"><span>${escHtml(watermark.a)}<br/>${escHtml(watermark.b)}</span></div>` : ""}
<div class="page">
${body.join("\n")}
</div>
</body>
</html>`;
}

/** Renders the document and returns it as an inline PDF response. */
export async function pdfResponse(html: string, fileName: string): Promise<Response> {
  const pdf = await htmlToPdf(html);
  // Headers are Latin-1 only; other characters go in the UTF-8 form (RFC 5987).
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${ascii}.pdf"; filename*=UTF-8''${encodeURIComponent(fileName)}.pdf`,
      "Cache-Control": "no-store",
    },
  });
}
