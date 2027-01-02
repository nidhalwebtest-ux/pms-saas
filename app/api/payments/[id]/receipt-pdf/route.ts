import { NextRequest } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { prisma } from "@/lib/prisma";
import { verifyShareFromRequest } from "@/lib/share-token";
import { getPdfI18n } from "@/lib/pdf-i18n";
import { getPdfBranding } from "@/lib/pdf/branding";
import { amountHtml, escHtml, ltr, txt } from "@/lib/pdf/html";
import {
  pdfResponse, renderAmountInWords, renderClosing, renderFacts, renderLetterhead, renderParty, renderPdfDocument,
  renderRows, renderSection, renderTable,
} from "@/lib/pdf/shell";

// Headless Chromium needs the Node runtime (not edge); allow time for cold-start launch.
export const runtime = "nodejs";
export const maxDuration = 60;

// ── Auth helper ───────────────────────────────────────────────────────────────

async function getActor() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { id: true, organizationId: true, organization: true },
  });
  return dbUser?.organizationId ? dbUser : null;
}

// ── GET handler ───────────────────────────────────────────────────────────────

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // Access via a signed public share link (?t=) OR an authenticated session.
  const share = verifyShareFromRequest(req, "receipt", id);
  let organizationId: string;
  if (share) {
    organizationId = share.org;
  } else {
    const actor = await getActor();
    if (!actor) return new Response("Unauthorized", { status: 401 });
    organizationId = actor.organizationId!;
  }

  const payment = await prisma.payment.findUnique({
    where: { id },
    include: {
      tenant: {
        select: {
          firstName: true, lastName: true, fullNameArabic: true, tenantType: true, corporateName: true,
          phone: true, organizationId: true,
        },
      },
      allocations: {
        include: { invoice: { select: { invoiceNumber: true, periodStart: true, periodEnd: true, status: true } } },
        orderBy: { createdAt: "asc" },
      },
      receivedBy: { select: { firstName: true, lastName: true } },
      bankAccount: { select: { bankName: true, label: true } },
    },
  });

  if (!payment) return new Response("Payment not found", { status: 404 });
  if (payment.tenant.organizationId !== organizationId) {
    return new Response("Unauthorized", { status: 403 });
  }

  const [brand, i18n] = await Promise.all([getPdfBranding(organizationId, { stamp: true }), getPdfI18n()]);
  const { t, bi, code } = i18n;

  const amount = Number(payment.amount);
  const receiptNumber = payment.paymentNumber ?? `PAY-${payment.id.slice(0, 8).toUpperCase()}`;
  const staff = [payment.receivedBy?.firstName, payment.receivedBy?.lastName].filter(Boolean).join(" ");
  const bank = [payment.bankAccount?.bankName, payment.bankAccount?.label].filter(Boolean).join(", ");

  const applied = brand.showPaymentHistory && payment.allocations.length > 0
    ? renderSection(i18n, bi("pdfs.receipt.sections.appliedTo"), renderTable(i18n, {
        columns: [
          { header: bi("pdfs.receipt.table.invoice") },
          { header: bi("pdfs.receipt.table.period") },
          { header: bi("pdfs.receipt.table.status"), width: "18%" },
          { header: bi("pdfs.receipt.table.applied"), width: "24%", align: "end" },
        ],
        rows: payment.allocations.map(({ invoice, amount: part }) => ({
          cells: [
            ltr(invoice.invoiceNumber),
            escHtml(`${i18n.dateShort(invoice.periodStart)} – ${i18n.dateShort(invoice.periodEnd)}`),
            escHtml(t(`pdfs.receipt.statuses.${invoice.status === "PAID" ? "paid" : "partial"}`)),
            amountHtml(Number(part)),
          ],
        })),
      }))
    : "";

  const html = renderPdfDocument({
    i18n,
    brand,
    title: receiptNumber,
    paper: "A5",
    body: [
      renderLetterhead({ brand, i18n, title: bi(payment.isRefund ? "pdfs.common.titles.refundReceipt" : "pdfs.receipt.title") }),
      renderFacts(i18n, [
        { label: bi("pdfs.receipt.fields.receiptNo"), html: ltr(receiptNumber) },
        { label: bi("pdfs.receipt.fields.date"), html: escHtml(i18n.dateShort(payment.date)) },
        { label: bi("pdfs.receipt.fields.amount"), html: `${amountHtml(amount)} ${escHtml(t("pdfs.common.omr"))}`, big: true },
      ]),
      `<section class="sec">${renderRows(i18n, [
        { label: bi(payment.isRefund ? "pdfs.common.paidTo" : "pdfs.receipt.fields.receivedFrom"), html: renderParty(payment.tenant) },
        { label: bi("pdfs.receipt.fields.phone"), html: payment.tenant.phone && ltr(payment.tenant.phone) },
        { label: bi("pdfs.receipt.fields.method"), html: escHtml(code("payments.methods", payment.method)) },
        { label: bi("pdfs.common.account"), html: bank && escHtml(bank) },
        { label: bi("pdfs.receipt.fields.reference"), html: payment.reference && ltr(payment.reference) },
        { label: bi("pdfs.receipt.fields.notes"), html: brand.showNotes && payment.notes ? txt(payment.notes) : null },
      ])}</section>`,
      `<section class="sec">${renderAmountInWords(i18n, amount)}</section>`,
      applied,
      renderClosing({
        brand,
        i18n,
        message: payment.isRefund ? undefined : bi("pdfs.receipt.footer.thankYou"),
        signatures: [{ label: bi("pdfs.common.receivedBy"), name: payment.isRefund ? "" : staff }, { label: bi("pdfs.common.authorizedSignature"), name: "", stamp: brand.stamp }],
      }),
    ],
  });

  return pdfResponse(html, `receipt-${receiptNumber}`);
}
