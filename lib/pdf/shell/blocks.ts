import { escHtml, formatAmount, ltr, txt } from "../html";
import { amountToWordsAr, amountToWordsEn } from "../amount-words";
import type { PdfBranding, PdfTerms } from "../branding";
import type { Bi, PdfI18n } from "@/lib/pdf-i18n";

/**
 * Building blocks of every PDF document, top to bottom: letterhead, key facts,
 * panels, (table.ts), totals, signatures, closing line.
 *
 * Labels are `Bi` (both languages) and are escaped here. Parameters named
 * `html` are inserted as they are: callers escape them with escHtml/ltr.
 */

/** Each document maps its own statuses to one of these. */
export type StatusTone = "success" | "danger" | "info" | "neutral" | "warning";

/** Direction and language of the second label. */
function second(b: string, i18n: PdfI18n): string {
  const rtl = i18n.otherLocale === "ar";
  return `<span class="b" lang="${i18n.otherLocale}"><bdi dir="${rtl ? "rtl" : "ltr"}">${escHtml(b)}</bdi></span>`;
}

function biHtml(l: Bi, i18n: PdfI18n): string {
  return `<span class="a">${txt(l.a)}</span>${l.b ? second(l.b, i18n) : ""}`;
}

/** The company's name in a language, or the one name it has. */
export function orgName(brand: PdfBranding, locale: PdfI18n["locale"]): string {
  return (locale === "ar" && brand.orgNameAr) || brand.orgName;
}

export interface LetterheadOptions {
  brand: PdfBranding;
  i18n: PdfI18n;
  title: Bi;
  status?: { label: string; tone: StatusTone };
  /** Shown on tax documents only. */
  showVatNumber?: boolean;
}

export function renderLetterhead({ brand, i18n, title, status, showVatNumber }: LetterheadOptions): string {
  const name = orgName(brand, i18n.locale);
  const otherName = orgName(brand, i18n.otherLocale);
  const contact = [
    brand.orgPhone ? ltr(brand.orgPhone) : "",
    brand.crNumber ? `${escHtml(i18n.t("pdfs.common.crNumber"))} ${ltr(brand.crNumber)}` : "",
    showVatNumber && brand.vatNumber ? `${escHtml(i18n.t("vatLabels.number"))} ${ltr(brand.vatNumber)}` : "",
  ].filter(Boolean).join(" · ");
  return `
  <header class="head">
    <div class="org">
      ${brand.showLogo && brand.logo ? `<img src="${escHtml(brand.logo)}" alt=""/>` : ""}
      <div>
        <div class="org-name">${txt(name)}</div>
        ${otherName !== name ? `<div class="org-name-b">${txt(otherName)}</div>` : ""}
        ${brand.orgAddress.map((l) => `<div class="org-line">${txt(l)}</div>`).join("")}
        ${contact ? `<div class="org-line">${contact}</div>` : ""}
      </div>
    </div>
    <div class="title">
      ${biHtml(title, i18n)}
      ${status ? `<span class="pill ${status.tone}">${escHtml(status.label)}</span>` : ""}
    </div>
  </header>`;
}

export interface Fact { label: Bi; html: string; sub?: string; big?: boolean }

/** The strip of 3-4 facts everyone looks for first (number, dates, amount). */
export function renderFacts(i18n: PdfI18n, facts: Fact[]): string {
  return `<div class="facts">${facts.map((f) => `
    <div class="fact"><div class="lbl">${biHtml(f.label, i18n)}</div><div class="val${f.big ? " big" : ""}">${f.html}</div>${f.sub ? `<div class="sub">${f.sub}</div>` : ""}</div>`).join("")}</div>`;
}

export function renderSection(i18n: PdfI18n, title: Bi, html: string): string {
  return `<section class="sec"><div class="sec-title">${biHtml(title, i18n)}</div>${html}</section>`;
}

/** Label/value rows; rows without a value are left out. */
export function renderRows(i18n: PdfI18n, rows: { label: Bi; html: string | null | undefined }[]): string {
  return rows.filter((r) => r.html).map((r) => `<div class="kv"><div class="lbl">${biHtml(r.label, i18n)}</div><div class="val">${r.html}</div></div>`).join("");
}

export function renderColumns(...sections: string[]): string {
  return `<div class="cols">${sections.join("")}</div>`;
}

/** A person or company, with the Arabic name or contact person underneath. */
export function renderParty(t: { firstName: string; lastName: string; fullNameArabic?: string | null; tenantType?: string | null; corporateName?: string | null }): string {
  const person = `${t.firstName} ${t.lastName}`.trim();
  const company = t.tenantType === "corporate" ? t.corporateName?.trim() : "";
  return `<div class="who-block"><div class="who">${txt(company || person)}</div>${company ? `<div>${txt(person)}</div>` : ""}${t.fullNameArabic ? `<div><bdi lang="ar">${escHtml(t.fullNameArabic)}</bdi></div>` : ""}</div>`;
}

export interface TotalsRow {
  label: Bi;
  amount: number;
  /** grand = the total; due = the highlighted last row. */
  kind?: "grand" | "due";
}

export function renderTotals(i18n: PdfI18n, rows: TotalsRow[], currency = i18n.t("pdfs.common.omr")): string {
  return `<div class="totals">${rows.map((r) => `
    <div class="row${r.kind ? ` ${r.kind}` : ""}"><div class="lbl">${biHtml(r.label, i18n)}</div><div class="val">${ltr(formatAmount(r.amount))}${r.kind ? ` ${escHtml(currency)}` : ""}</div></div>`).join("")}</div>`;
}

/** Totals on the end side, supporting text on the start side. */
export function renderSummary(startHtml: string, totalsHtml: string): string {
  return `<div class="summary"><div>${startHtml}</div>${totalsHtml}</div>`;
}

export function renderAmountInWords(i18n: PdfI18n, amount: number): string {
  const lines = [
    `<p lang="en" dir="ltr" style="text-align:${i18n.dir === "rtl" ? "right" : "left"}">${escHtml(amountToWordsEn(amount))}</p>`,
    `<p lang="ar" dir="rtl" style="text-align:${i18n.dir === "rtl" ? "right" : "left"}">${escHtml(amountToWordsAr(amount))}</p>`,
  ];
  if (i18n.locale === "ar") lines.reverse();
  return `<div class="words"><div class="lbl">${biHtml(i18n.bi("pdfs.common.amountInWords"), i18n)}</div>${lines.join("")}</div>`;
}

export function renderNote(i18n: PdfI18n, label: Bi, text: string): string {
  return `<div class="note"><div class="lbl">${biHtml(label, i18n)}</div>${txt(text.trim())}</div>`;
}

export function renderAlert(i18n: PdfI18n, label: Bi, text: string): string {
  return `<div class="alert"><div class="lbl">${biHtml(label, i18n)}</div>${txt(text)}</div>`;
}

export interface Step { label: string; sub: string[]; state: "done" | "pending" | "rejected" }

export function renderSteps(steps: Step[]): string {
  return `<div class="steps">${steps.map((s) => `
    <div class="step ${s.state}"><div class="a">${escHtml(s.label)}</div>${s.sub.filter(Boolean).map((l) => `<div class="sub">${txt(l)}</div>`).join("")}</div>`).join("")}</div>`;
}

/** The company's own terms, side by side when written in both languages. */
export function renderTerms(i18n: PdfI18n, terms: PdfTerms): string {
  const texts = [i18n.locale, i18n.otherLocale].filter((l) => terms[l])
    .map((l) => `<div lang="${l}" dir="${l === "ar" ? "rtl" : "ltr"}">${escHtml(terms[l])}</div>`);
  if (!texts.length) return "";
  return renderSection(i18n, i18n.bi("pdfs.common.terms"), `<div class="terms${texts.length > 1 ? " two" : ""}">${texts.join("")}</div>`);
}

export interface ClosingOptions {
  brand: PdfBranding;
  i18n: PdfI18n;
  /** Used when the company has not written its own footer text. */
  message?: Bi;
  /** Signature lines; hidden when the company turned them off. */
  signatures?: { label: Bi; name?: string; stamp?: string | null }[];
}

/** Signatures and the company's closing line, at the foot of the last page. */
export function renderClosing({ brand, i18n, message, signatures }: ClosingOptions): string {
  const own = { en: brand.footerText?.trim() ?? "", ar: brand.footerTextAr?.trim() ?? "" };
  const text = own.en || own.ar ? { a: own[i18n.locale] || own[i18n.otherLocale], b: own[i18n.locale] ? own[i18n.otherLocale] : "" } : message;
  const signs = brand.showSignature && signatures?.length
    ? `<div class="signs${signatures.some((s) => s.stamp) ? " stamped" : ""}">${signatures.map((s) => `<div class="sign">${s.stamp ? `<img src="${escHtml(s.stamp)}" alt=""/>` : ""}${s.name !== undefined ? `<div class="who-name">${escHtml(s.name)}</div>` : ""}<div class="line lbl">${biHtml(s.label, i18n)}</div></div>`).join("")}</div>`
    : "";
  const thanks = text?.a ? `<div class="thanks"><span class="a">${txt(text.a)}</span>${text.b ? second(text.b, i18n) : ""}</div>` : "";
  return signs || thanks ? `<footer class="closing">${signs}${thanks}</footer>` : "";
}
