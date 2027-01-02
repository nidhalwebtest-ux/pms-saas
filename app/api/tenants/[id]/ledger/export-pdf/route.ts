import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { requireOrgUser } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { getSelectedPropertyId } from "@/lib/selected-property";
import { getEffectivePropertyIds } from "@/lib/property-scope";
import { verifyShareFromRequest } from "@/lib/share-token";
import { getPdfI18n } from "@/lib/pdf-i18n";
import { getPdfBranding } from "@/lib/pdf/branding";
import { amountHtml, escHtml, ltr } from "@/lib/pdf/html";
import {
  pdfResponse, renderClosing, renderColumns, renderFacts, renderLetterhead, renderParty, renderPdfDocument,
  renderRows, renderSection, renderTable,
} from "@/lib/pdf/shell";

// Headless Chromium needs the Node runtime (not edge); allow time for cold-start launch.
export const runtime = "nodejs";
export const maxDuration = 60;

const toBaisa = (v: unknown) => Math.round(Number(v) * 1000);

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: tenantId } = await params;

  // Access via a signed public share link (?t=) OR an authenticated session.
  const share = verifyShareFromRequest(req, "ledger", tenantId);
  let organizationId: string;
  if (share) {
    organizationId = share.org;
  } else {
    try { organizationId = (await requireOrgUser()).organizationId; }
    catch { return new Response("Unauthorized", { status: 401 }); }
  }

  const sp = new URL(req.url).searchParams;
  const dateFrom      = sp.get("dateFrom") ?? "";
  const dateTo        = sp.get("dateTo")   ?? "";

  const tenant = await prisma.tenant.findUnique({
    where:  { id: tenantId },
    select: {
      organizationId: true, firstName: true, lastName: true, fullNameArabic: true,
      tenantType: true, corporateName: true, phone: true, email: true,
    },
  });
  if (!tenant || tenant.organizationId !== organizationId)
    return new Response("Tenant not found", { status: 404 });

  // Scope to the selected building (matches the on-screen ledger). Public share
  // links carry the building captured at share time; sessions use the cookie.
  const propIds = share
    ? (share.prop ? [share.prop] : null)
    : await getEffectivePropertyIds(await getSelectedPropertyId());
  const resScope: Prisma.ReservationWhereInput = propIds
    ? {
        OR: [
          { unit: { propertyId: { in: propIds } } },
          { reservationUnits: { some: { unit: { propertyId: { in: propIds } } } } },
        ],
      }
    : {};
  const invoicePropScope: Prisma.InvoiceWhereInput = propIds ? { propertyId: { in: propIds } } : {};
  const txnResScope = propIds ? { reservation: resScope } : {};

  // Date filters
  const dateGte = dateFrom ? new Date(dateFrom) : undefined;
  const dateLte = dateTo   ? new Date(new Date(dateTo).setHours(23, 59, 59, 999)) : undefined;

  const [invoices, payments, refunds, returns] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        tenantId,
        organizationId: organizationId,
        status: { notIn: ["CANCELLED", "VOID", "DRAFT"] },
        ...invoicePropScope,
        ...(dateGte || dateLte ? { issueDate: { ...(dateGte ? { gte: dateGte } : {}), ...(dateLte ? { lte: dateLte } : {}) } } : {}),
      },
      select: {
        id: true, invoiceNumber: true, periodStart: true, periodEnd: true,
        totalAmount: true, issueDate: true, monthNumber: true,
        reservation: { select: { reservationNumber: true } },
      },
      orderBy: { issueDate: "asc" },
    }),
    prisma.payment.findMany({
      where: {
        tenantId,
        organizationId: organizationId,
        isRefund: false,
        ...txnResScope,
        ...(dateGte || dateLte ? { date: { ...(dateGte ? { gte: dateGte } : {}), ...(dateLte ? { lte: dateLte } : {}) } } : {}),
      },
      select: { id: true, paymentNumber: true, amount: true, date: true, method: true, reference: true },
      orderBy: { date: "asc" },
    }),
    prisma.payment.findMany({
      where: {
        tenantId,
        organizationId: organizationId,
        isRefund: true,
        ...txnResScope,
        ...(dateGte || dateLte ? { date: { ...(dateGte ? { gte: dateGte } : {}), ...(dateLte ? { lte: dateLte } : {}) } } : {}),
      },
      select: { id: true, paymentNumber: true, amount: true, date: true, method: true, reference: true },
      orderBy: { date: "asc" },
    }),
    prisma.return.findMany({
      where: {
        tenantId,
        organizationId: organizationId,
        status: "active",
        ...txnResScope,
        ...(dateGte || dateLte ? { createdAt: { ...(dateGte ? { gte: dateGte } : {}), ...(dateLte ? { lte: dateLte } : {}) } } : {}),
      },
      select: { id: true, returnNumber: true, returnAmount: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const [brand, i18n] = await Promise.all([getPdfBranding(organizationId), getPdfI18n()]);
  const { t, bi, code, dateShort } = i18n;
  const omr = (n: number) => `${amountHtml(n)} ${escHtml(t("pdfs.common.omr"))}`;

  // ── Entries, in baisa. Charges raise the balance, payments and returns lower it. ──
  type Entry = { date: Date; type: "Invoice" | "Payment" | "Return" | "Refund"; number: string; details: (string | null)[]; debit: number; credit: number };
  const payNumber = (p: { id: string; paymentNumber: string | null }) => p.paymentNumber ?? p.id.slice(0, 8).toUpperCase();

  const entries: Entry[] = [
    ...invoices.map((inv) => ({
      date: inv.issueDate, type: "Invoice" as const, number: inv.invoiceNumber,
      details: [
        inv.monthNumber ? t("pdfs.ledger.month", { n: inv.monthNumber }) : null,
        `${dateShort(inv.periodStart)} – ${dateShort(inv.periodEnd)}`,
        inv.reservation?.reservationNumber ?? null,
      ],
      debit: toBaisa(inv.totalAmount), credit: 0,
    })),
    ...payments.map((p) => ({
      date: p.date, type: "Payment" as const, number: payNumber(p),
      details: [code("payments.methods", p.method), p.reference], debit: 0, credit: toBaisa(p.amount),
    })),
    ...returns.map((r) => ({
      date: r.createdAt, type: "Return" as const, number: r.returnNumber, details: [], debit: 0, credit: toBaisa(r.returnAmount),
    })),
    ...refunds.map((p) => ({
      date: p.date, type: "Refund" as const, number: payNumber(p),
      details: [code("payments.methods", p.method), p.reference], debit: toBaisa(p.amount), credit: 0,
    })),
  ].sort((a, b) => a.date.getTime() - b.date.getTime());

  const sum = (pick: (e: Entry) => number) => entries.reduce((total, e) => total + pick(e), 0);
  const ofType = (type: Entry["type"]) => sum((e) => (e.type === type ? e.debit + e.credit : 0)) / 1000;
  const totalDebit = sum((e) => e.debit);
  const totalCredit = sum((e) => e.credit);
  const balance = (totalDebit - totalCredit) / 1000;

  const period = dateFrom || dateTo
    ? t("pdfs.ledger.periodRange", {
        from: dateFrom ? i18n.dayOnly(dateFrom) : t("pdfs.ledger.periodAll"),
        to:   dateTo   ? i18n.dayOnly(dateTo)   : t("pdfs.ledger.periodToday"),
      })
    : t("pdfs.ledger.periodAllTime");

  const tenantName = `${tenant.firstName} ${tenant.lastName}`.trim();
  const printed = t("pdfs.common.printed", { date: dateShort(new Date()) });

  let running = 0;
  const html = renderPdfDocument({
    i18n,
    brand,
    title: tenantName,
    footerNote: printed,
    body: [
      renderLetterhead({ brand, i18n, title: bi("pdfs.ledger.title") }),
      renderColumns(
        renderSection(i18n, bi("pdfs.ledger.labels.tenant"), renderParty(tenant)),
        `<section class="sec">${renderRows(i18n, [
          { label: bi("pdfs.ledger.labels.period"), html: escHtml(period) },
          { label: bi("pdfs.receipt.fields.phone"), html: tenant.phone && ltr(tenant.phone) },
          { label: bi("pdfs.common.email"), html: tenant.email && ltr(tenant.email) },
        ])}</section>`,
      ),
      renderFacts(i18n, [
        { label: bi("pdfs.ledger.summary.totalCharged"), html: omr(ofType("Invoice")), sub: escHtml(t("pdfs.ledger.summary.invoicesCount", { count: invoices.length })), big: true },
        { label: bi("pdfs.ledger.summary.totalPaid"), html: omr(ofType("Payment") - ofType("Refund")), sub: escHtml([
          t("pdfs.ledger.summary.paymentsCount", { count: payments.length }),
          refunds.length ? t("pdfs.ledger.summary.refundsCount", { count: refunds.length }) : "",
        ].filter(Boolean).join(" · ")), big: true },
        { label: bi("pdfs.ledger.summary.totalReturned"), html: omr(ofType("Return")), sub: escHtml(t("pdfs.ledger.summary.returnsCount", { count: returns.length })), big: true },
        { label: bi(balance < 0 ? "pdfs.ledger.summary.creditBalance" : "pdfs.ledger.summary.balanceDue"), html: omr(Math.abs(balance)), sub: balance === 0 ? escHtml(t("pdfs.ledger.summary.settled")) : undefined, big: true },
      ]),
      `<section class="sec">${renderTable(i18n, {
        dense: true,
        columns: [
          { header: bi("pdfs.ledger.table.date"), width: "13%" },
          { header: bi("pdfs.ledger.table.type"), width: "11%" },
          { header: bi("pdfs.ledger.table.description") },
          { header: bi("pdfs.ledger.table.charges"), width: "15%", align: "end" },
          { header: bi("pdfs.ledger.table.payments"), width: "15%", align: "end" },
          { header: bi("pdfs.ledger.table.balance"), width: "15%", align: "end" },
        ],
        rows: entries.length === 0 ? [] : [
          ...entries.map((e) => {
            running += e.debit - e.credit;
            const details = e.details.filter((d): d is string => !!d).map((d) => `<bdi>${escHtml(d)}</bdi>`).join(" · ");
            return {
              cells: [
                escHtml(dateShort(e.date)),
                escHtml(t(`pdfs.ledger.types.${e.type}`)),
                `${ltr(e.number)}${details ? ` <span class="sub">${details}</span>` : ""}`,
                e.debit ? amountHtml(e.debit / 1000) : "",
                e.credit ? amountHtml(e.credit / 1000) : "",
                amountHtml(running / 1000),
              ],
            };
          }),
          { kind: "total" as const, cells: [{ html: escHtml(t("pdfs.ledger.totals")), colSpan: 3 }, amountHtml(totalDebit / 1000), amountHtml(totalCredit / 1000), amountHtml(balance)] },
        ],
        empty: t("pdfs.ledger.noTransactions"),
      })}</section>`,
      renderClosing({ brand, i18n }),
    ],
  });

  return pdfResponse(html, `ledger-${tenantName.replace(/\s+/g, "-")}`);
}
