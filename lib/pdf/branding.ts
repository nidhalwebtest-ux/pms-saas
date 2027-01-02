import { prisma } from "@/lib/prisma";
import { loadStamp } from "@/lib/company-stamp";

/**
 * Org-level PDF customization shared by every document template. One small query
 * per render returns branding (logo, brand colour, footer), the company details
 * for the letterhead, and section toggles. Status colours stay semantic.
 */

export interface PdfTerms { en: string; ar: string }

export interface PdfBranding {
  /** As chosen in settings; used for fills and rules. */
  brandColor: string;
  /** Text colour that is readable on top of brandColor. */
  onBrand: string;
  /** Brand colour when it is readable on white, otherwise near-black. */
  brandText: string;
  orgName: string;
  orgNameAr: string | null;
  crNumber: string | null;
  /** Street, then area and city. */
  orgAddress: string[];
  orgPhone: string | null;
  vatNumber: string | null;
  logo: string | null;
  footerText: string | null;
  footerTextAr: string | null;
  invoiceTerms: PdfTerms;
  reservationTerms: PdfTerms;
  /** Stamp or signature image as a data URI. Only loaded on request. */
  stamp: string | null;
  paperSize: "A4" | "Letter";
  showLogo: boolean;
  showSignature: boolean;
  showPaymentHistory: boolean;
  showNotes: boolean;
}

const DEFAULT_BRAND = "#185FA5";
const INK = "#111827";

/** WCAG relative luminance of #rrggbb: 0 = black, 1 = white. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Colours for a company's brand colour, readable whatever colour they picked. */
export function brandColors(input: string | null | undefined): Pick<PdfBranding, "brandColor" | "onBrand" | "brandText"> {
  const m = /^#?([0-9a-f]{6})$/i.exec((input ?? "").trim());
  const brandColor = m ? `#${m[1]}` : DEFAULT_BRAND;
  const contrastOnWhite = 1.05 / (luminance(brandColor) + 0.05);
  return {
    brandColor,
    onBrand: contrastOnWhite >= 3 ? "#ffffff" : INK,
    brandText: contrastOnWhite >= 4.5 ? brandColor : INK,
  };
}

/** `stamp: true` also loads the stamp image; ask for it only on final documents that carry one. */
export async function getPdfBranding(orgId: string, opts: { stamp?: boolean } = {}): Promise<PdfBranding> {
  const o = await prisma.organization.findUnique({
    where: { id: orgId },
    select: {
      name: true, nameAr: true, crNumber: true, address: true, city: true, area: true, phone: true, vatNumber: true, logo: true,
      pdfBrandColor: true, pdfFooterText: true, pdfFooterTextAr: true,
      pdfPaperSize: true, pdfShowLogo: true, pdfShowSignature: true,
      pdfShowPaymentHistory: true, pdfShowNotes: true,
      pdfInvoiceTerms: true, pdfInvoiceTermsAr: true, pdfReservationTerms: true, pdfReservationTermsAr: true, pdfStampPath: true,
    },
  });
  return {
    ...brandColors(o?.pdfBrandColor),
    orgName: o?.name ?? "",
    orgNameAr: o?.nameAr?.trim() || null,
    crNumber: o?.crNumber?.trim() || null,
    invoiceTerms: { en: o?.pdfInvoiceTerms?.trim() ?? "", ar: o?.pdfInvoiceTermsAr?.trim() ?? "" },
    reservationTerms: { en: o?.pdfReservationTerms?.trim() ?? "", ar: o?.pdfReservationTermsAr?.trim() ?? "" },
    stamp: opts.stamp && o?.pdfShowSignature ? await loadStamp(o.pdfStampPath) : null,
    orgAddress: [o?.address, [o?.area, o?.city].filter(Boolean).join(", ")].filter((x): x is string => !!x?.trim()),
    orgPhone: o?.phone ?? null,
    vatNumber: o?.vatNumber ?? null,
    logo: o?.logo ?? null,
    footerText: o?.pdfFooterText ?? null,
    footerTextAr: o?.pdfFooterTextAr ?? null,
    paperSize: (o?.pdfPaperSize === "Letter" ? "Letter" : "A4"),
    showLogo: o?.pdfShowLogo ?? true,
    showSignature: o?.pdfShowSignature ?? true,
    showPaymentHistory: o?.pdfShowPaymentHistory ?? true,
    showNotes: o?.pdfShowNotes ?? true,
  };
}
