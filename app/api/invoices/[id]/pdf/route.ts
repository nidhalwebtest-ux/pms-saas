import { NextRequest } from "next/server";
import { requireOrgUser } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { sumTaxes } from "@/lib/vat";
import { verifyShareFromRequest } from "@/lib/share-token";
import { getPdfI18n } from "@/lib/pdf-i18n";
import { getPdfBranding } from "@/lib/pdf/branding";
import { amountHtml, escHtml, ltr, txt } from "@/lib/pdf/html";
import { parseLineItem } from "@/lib/pdf/line-item";
import {
  pdfResponse, renderAmountInWords, renderClosing, renderColumns, renderFacts, renderLetterhead, renderNote,
  renderParty, renderPdfDocument, renderRows, renderSection, renderSummary, renderTable, renderTerms, renderTotals,
  type PdfTableRow, type StatusTone, type TotalsRow,
} from "@/lib/pdf/shell";

// Headless Chromium needs the Node runtime (not edge); allow time for cold-start launch.
export const runtime = "nodejs";
export const maxDuration = 60;

type StatusKey = "draft" | "pending" | "partiallyPaid" | "paid" | "overdue" | "returned" | "cancelled";

const TONE: Record<StatusKey, StatusTone> = {
  draft: "neutral", pending: "info", partiallyPaid: "warning", paid: "success", overdue: "danger", returned: "neutral", cancelled: "neutral",
};

function statusOf(inv: { status: string; balanceDue: unknown; dueDate: Date }): StatusKey {
  if (inv.status === "CANCELLED" || inv.status === "VOID") return "cancelled";
  if (inv.status === "DRAFT") return "draft";
  if (inv.status === "RETURNED") return "returned";
  if (inv.status === "PAID" || Number(inv.balanceDue) <= 0) return "paid";
  if (inv.dueDate.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10)) return "overdue";
  return inv.status === "PARTIALLY_PAID" || inv.status === "PARTIAL" ? "partiallyPaid" : "pending";
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // Access via a signed public share link (?t=) OR an authenticated session.
  const share = verifyShareFromRequest(req, "invoice", id);
  let organizationId: string;
  if (share) {
    organizationId = share.org;
  } else {
    try { organizationId = (await requireOrgUser()).organizationId; }
    catch { return new Response("Unauthorized", { status: 401 }); }
  }

  const invoice = await prisma.invoice.findUnique({
    where: { id },
    include: {
      tenant: true,
      reservation: { include: { reservationUnits: { include: { unit: true } } } },
      property: true,
      lineItems: { include: { unit: true }, orderBy: { sortOrder: "asc" } },
      allocations: {
        include: { payment: { select: { date: true, method: true, reference: true, isRefund: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!invoice || invoice.organizationId !== organizationId) {
    return new Response("Invoice not found", { status: 404 });
  }

  const status = statusOf(invoice);
  const final = status !== "draft" && status !== "cancelled";
  const [brand, i18n] = await Promise.all([getPdfBranding(organizationId, { stamp: final }), getPdfI18n()]);
  const { t, bi, biCur, code } = i18n;
  const { tenant, reservation, lineItems: lines } = invoice;

  const total    = Number(invoice.totalAmount);
  const subtotal = Number(invoice.subtotal);
  const discount = Number(invoice.discountAmount);
  const service  = Number(invoice.serviceCharge);
  const tourism  = Number(invoice.tourismFee);
  const tax      = Number(invoice.taxAmount);
  const paid     = Number(invoice.amountPaid);
  const credited = Number(invoice.creditedAmount);
  const balance  = Number(invoice.balanceDue);
  const settled  = status === "paid";

  // ── Lines ─────────────────────────────────────────────────────────────────
  const rows: PdfTableRow[] = lines.map((item) => {
    const p = parseLineItem(item.description, item.unit?.name ?? null);
    const rate = p.from ? p.rateName ?? t("pdfs.common.standardRate") : null;
    const dates = p.from && p.to ? `${i18n.dayOnly(p.from)} – ${i18n.dayOnly(p.to)}` : null;
    const season = item.seasonalPriceName && !(rate ?? p.text)?.includes(item.seasonalPriceName) ? item.seasonalPriceName : null;
    const [first, ...more] = [p.unit, rate, p.text, dates, season].filter(Boolean);
    return {
      cells: [
        `<strong>${txt(first)}</strong>${more.length ? `<div class="sub">${more.map(txt).join(" · ")}</div>` : ""}`,
        ltr(Number(item.quantity)),
        amountHtml(Number(item.unitPrice)),
        amountHtml(Number(item.lineTotal)),
      ],
    };
  });

  const rates = (pick: (li: (typeof lines)[number]) => [amount: unknown, rate: unknown]) =>
    [...new Set(lines.map(pick).filter(([amount]) => Number(amount) > 0).map(([, rate]) => Number(rate)))].join(" / ");
  const beforeFees = total - sumTaxes(invoice);

  const totals: TotalsRow[] = [
    { label: bi("invoices.print.subtotal"), amount: subtotal },
    ...(discount > 0 ? [{ label: bi("invoices.print.discount"), amount: -discount }] : []),
    ...(service + tourism > 0 && beforeFees.toFixed(3) !== subtotal.toFixed(3) ? [{ label: bi("vatLabels.beforeFees"), amount: beforeFees }] : []),
    ...(service > 0 ? [{ label: bi("vatLabels.serviceRate", { rate: rates((li) => [li.serviceAmount, li.serviceRate]) }), amount: service }] : []),
    ...(tourism > 0 ? [{ label: bi("vatLabels.tourismRate", { rate: rates((li) => [li.tourismAmount, li.tourismRate]) }), amount: tourism }] : []),
    ...(tax > 0 ? [
      { label: bi("vatLabels.net"), amount: total - tax },
      { label: bi("vatLabels.addedRate", { rate: rates((li) => [li.vatAmount, li.vatRate]) }), amount: tax },
    ] : []),
    { label: bi("invoices.print.total"), amount: total, kind: "grand" },
    ...(paid > 0 ? [{ label: bi("invoices.print.totalPaid"), amount: -paid }] : []),
    ...(credited > 0 ? [{ label: bi("pdfs.common.credited"), amount: -credited }] : []),
    ...(status === "cancelled" ? [] : [{ label: settled ? bi("pdfs.common.paidInFull") : bi("invoices.print.balanceDue"), amount: balance, kind: "due" as const }]),
  ];

  const nights = Math.round((reservation.endDate.getTime() - reservation.startDate.getTime()) / 86_400_000);
  const title = bi(tax > 0 ? "pdfs.common.titles.taxInvoice" : "pdfs.common.titles.invoice");

  const html = renderPdfDocument({
    i18n,
    brand,
    title: invoice.invoiceNumber,
    watermark: final ? undefined : bi(`invoices.statuses.${status}`),
    body: [
      renderLetterhead({ brand, i18n, title, status: { label: t(`invoices.statuses.${status}`), tone: TONE[status] }, showVatNumber: tax > 0 }),
      renderFacts(i18n, [
        { label: bi("invoices.print.invoiceMeta.invoiceNo"), html: ltr(invoice.invoiceNumber) },
        { label: bi("invoices.print.invoiceMeta.issueDate"), html: escHtml(i18n.dateShort(invoice.issueDate)) },
        { label: bi("invoices.print.invoiceMeta.dueDate"), html: escHtml(i18n.dateShort(invoice.dueDate)) },
      ]),
      renderColumns(
        renderSection(i18n, bi("invoices.print.billTo"), renderParty(tenant) + renderRows(i18n, [
          { label: bi("pdfs.receipt.fields.phone"), html: tenant.phone && ltr(tenant.phone) },
          { label: bi("pdfs.common.email"), html: tenant.email && ltr(tenant.email) },
          { label: tenant.idType && i18n.has(`tenants.idTypes.${tenant.idType}`) ? bi(`tenants.idTypes.${tenant.idType}`) : bi("pdfs.common.idNumber"), html: tenant.idNumber && ltr(tenant.idNumber) },
        ])),
        renderSection(i18n, bi("invoices.print.reservation"), renderRows(i18n, [
          { label: bi("invoices.print.refNo"), html: reservation.reservationNumber && ltr(reservation.reservationNumber) },
          { label: bi("pdfs.common.property"), html: invoice.property && escHtml(invoice.property.name) },
          { label: bi("invoices.print.units"), html: txt(reservation.reservationUnits.map((ru) => ru.unit.name).join(", ")) },
          { label: bi("invoices.print.checkIn"), html: escHtml(i18n.dateShort(reservation.startDate)) },
          { label: bi("invoices.print.checkOut"), html: escHtml(i18n.dateShort(reservation.endDate)) },
          invoice.invoiceType === "MONTHLY" && invoice.monthNumber
            ? { label: bi("invoices.print.month"), html: ltr(invoice.monthNumber) }
            : { label: bi("invoices.print.duration"), html: escHtml(t("invoices.print.nights", { count: nights })) },
        ])),
      ),
      renderSection(i18n, bi("invoices.print.charges"), renderTable(i18n, {
        columns: [
          { header: bi("invoices.print.description") },
          { header: bi("invoices.print.qty"), width: "11%", align: "end" },
          { header: biCur("invoices.print.rate"), width: "18%", align: "end" },
          { header: biCur("invoices.print.amount"), width: "20%", align: "end" },
        ],
        rows,
      })),
      renderSummary(
        renderAmountInWords(i18n, total)
          + (brand.showNotes && invoice.notes ? renderNote(i18n, bi("invoices.print.notesLabel"), invoice.notes) : ""),
        renderTotals(i18n, totals),
      ),
      brand.showPaymentHistory && invoice.allocations.length > 0
        ? renderSection(i18n, bi("invoices.print.paymentHistory"), renderTable(i18n, {
            columns: [
              { header: bi("invoices.print.paymentDate"), width: "24%" },
              { header: bi("invoices.print.paymentMethod") },
              { header: bi("invoices.print.paymentReference") },
              { header: biCur("invoices.print.paymentAmount"), width: "20%", align: "end" },
            ],
            rows: invoice.allocations.map(({ payment, amount }) => ({
              cells: [
                escHtml(i18n.dateShort(payment.date)),
                escHtml(`${code("payments.methods", payment.method)}${payment.isRefund ? ` ${t("pdfs.common.refundSuffix")}` : ""}`),
                payment.reference ? ltr(payment.reference) : "—",
                amountHtml(payment.isRefund ? -Number(amount) : Number(amount)),
              ],
            })),
          }))
        : "",
      renderTerms(i18n, brand.invoiceTerms),
      renderClosing({
        brand,
        i18n,
        message: bi("invoices.print.thankYou"),
        signatures: [{ label: bi("pdfs.common.customerSignature") }, { label: bi("pdfs.common.authorizedSignature"), stamp: brand.stamp }],
      }),
    ],
  });

  return pdfResponse(html, `invoice-${invoice.invoiceNumber}`);
}
