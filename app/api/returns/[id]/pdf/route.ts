import { NextRequest } from "next/server";
import { requireOrgUser } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { taxRows, taxTotals } from "@/lib/vat";
import { verifyShareFromRequest } from "@/lib/share-token";
import { returnStatusKey } from "@/components/ui";
import { getPdfI18n } from "@/lib/pdf-i18n";
import { getPdfBranding } from "@/lib/pdf/branding";
import { amountHtml, escHtml, ltr, txt } from "@/lib/pdf/html";
import {
  pdfResponse, renderAmountInWords, renderClosing, renderColumns, renderFacts, renderLetterhead, renderNote,
  renderParty, renderPdfDocument, renderRows, renderSection, renderSummary, renderTable, renderTotals,
  type StatusTone,
} from "@/lib/pdf/shell";

// Headless Chromium needs the Node runtime (not edge); allow time for cold-start launch.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // Access via a signed public share link (?t=) OR an authenticated session.
  const share = verifyShareFromRequest(req, "return", id);
  let organizationId: string;
  if (share) {
    organizationId = share.org;
  } else {
    try { organizationId = (await requireOrgUser()).organizationId; }
    catch { return new Response("Unauthorized", { status: 401 }); }
  }

  const ret = await prisma.return.findUnique({
    where: { id },
    include: {
      tenant: true,
      reservation: { include: { reservationUnits: { include: { unit: true } } } },
      invoice: { select: { id: true, invoiceNumber: true } },
      lineItems: { orderBy: { createdAt: "asc" } },
      refundProcessedBy: { select: { firstName: true, lastName: true } },
    },
  });

  if (!ret || ret.organizationId !== organizationId) {
    return new Response("Return not found", { status: 404 });
  }

  const [brand, i18n] = await Promise.all([getPdfBranding(organizationId, { stamp: ret.status !== "cancelled" }), getPdfI18n()]);
  const { t, bi, biCur, code } = i18n;
  const { tenant, reservation } = ret;

  const amount = Number(ret.returnAmount);
  const refund = Number(ret.refundAmount);
  const statusKey = returnStatusKey(ret.status, ret.refundStatus); // active | refundPending | refunded | cancelled
  const tone: Record<string, StatusTone> = { refunded: "success", refundPending: "warning", active: "neutral", cancelled: "neutral" };
  const taxes = taxRows({ ...taxTotals(ret), vatInclusive: true });
  const refundDone = ret.refundStatus === "COMPLETED";
  const quantity = t(ret.returnType === "MONTHLY" ? "pdfs.reservation.duration.months" : "pdfs.reservation.duration.nights", { count: ret.returnDays });
  const processedBy = [ret.refundProcessedBy?.firstName, ret.refundProcessedBy?.lastName].filter(Boolean).join(" ");

  const html = renderPdfDocument({
    i18n,
    brand,
    title: ret.returnNumber,
    watermark: statusKey === "cancelled" ? bi("returns.statuses.cancelled") : undefined,
    body: [
      renderLetterhead({
        brand, i18n, title: bi("pdfs.common.titles.creditNote"), showVatNumber: Number(ret.taxAmount) > 0,
        status: { label: t(`returns.statuses.${statusKey}`), tone: tone[statusKey] ?? "neutral" },
      }),
      renderFacts(i18n, [
        { label: bi("returns.print.creditNoteNo"), html: ltr(ret.returnNumber) },
        { label: bi("returns.print.issueDate"), html: escHtml(i18n.dateShort(ret.createdAt)) },
        ...(ret.invoice ? [{ label: bi("returns.print.appliedInvoice"), html: ltr(ret.invoice.invoiceNumber) }] : []),
      ]),
      renderColumns(
        renderSection(i18n, bi("returns.print.billTo"), renderParty(tenant) + renderRows(i18n, [
          { label: bi("pdfs.receipt.fields.phone"), html: tenant.phone && ltr(tenant.phone) },
          { label: bi("pdfs.common.email"), html: tenant.email && ltr(tenant.email) },
        ])),
        renderSection(i18n, bi("returns.detail.returnDetails"), renderRows(i18n, [
          { label: bi("returns.detail.reservation"), html: reservation.reservationNumber && ltr(reservation.reservationNumber) },
          { label: bi("returns.detail.unitLabel"), html: txt(reservation.reservationUnits.map((ru) => ru.unit.name).join(", ")) },
          { label: bi("returns.detail.period"), html: escHtml(`${i18n.dateShort(ret.returnFrom)} – ${i18n.dateShort(ret.returnTo)}`) },
          { label: bi("returns.detail.quantity"), html: escHtml(quantity) },
          { label: bi("returns.detail.reason"), html: txt(ret.reason) },
        ])),
      ),
      renderSection(i18n, bi("returns.detail.lineItems"), renderTable(i18n, {
        columns: [
          { header: bi("returns.detail.description") },
          { header: bi("returns.detail.qty"), width: "11%", align: "end" },
          { header: biCur("returns.detail.unitPrice"), width: "20%", align: "end" },
          { header: biCur("returns.detail.lineTotal"), width: "20%", align: "end" },
        ],
        rows: ret.lineItems.map((li) => ({
          cells: [`<strong>${txt(li.description)}</strong>`, ltr(Number(li.quantity)), amountHtml(Number(li.unitPrice)), amountHtml(Number(li.lineTotal))],
        })),
        empty: t("returns.detail.noLineItems"),
      })),
      renderSummary(
        renderAmountInWords(i18n, amount)
          + (brand.showNotes && ret.notes ? renderNote(i18n, bi("returns.detail.notes"), ret.notes) : ""),
        renderTotals(i18n, [
          { label: bi("returns.detail.returnTotal"), amount, kind: "grand" },
          ...taxes.map((x) => ({ label: bi(`vatLabels.${x.label}`), amount: x.amount })),
          ...(ret.refundRequired ? [{ label: bi(refundDone ? "returns.detail.refunded" : "returns.detail.refundDue"), amount: refund, kind: "due" as const }] : []),
        ]),
      ),
      ret.refundRequired && refundDone
        ? renderSection(i18n, bi("returns.detail.refundInfo"), renderColumns(
            `<div>${renderRows(i18n, [
              { label: bi("returns.detail.refundMethod"), html: ret.refundMethod && escHtml(code("payments.methods", ret.refundMethod)) },
              { label: bi("returns.detail.refundReference"), html: ret.refundReference && ltr(ret.refundReference) },
            ])}</div>`,
            `<div>${renderRows(i18n, [
              { label: bi("returns.detail.refundDate"), html: ret.refundDate && escHtml(i18n.dateShort(ret.refundDate)) },
              { label: bi("returns.detail.refundProcessedBy"), html: escHtml(processedBy) },
            ])}</div>`,
          ))
        : "",
      renderClosing({
        brand,
        i18n,
        message: bi("returns.print.thankYou"),
        signatures: [{ label: bi("pdfs.common.customerSignature") }, { label: bi("pdfs.common.authorizedSignature"), stamp: brand.stamp }],
      }),
    ],
  });

  return pdfResponse(html, `credit-note-${ret.returnNumber}`);
}
