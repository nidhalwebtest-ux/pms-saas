import { NextRequest } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { prisma } from "@/lib/prisma";
import { taxRows } from "@/lib/vat";
import { verifyShareFromRequest } from "@/lib/share-token";
import { getDisplayStatus, type StoredStatus } from "@/lib/reservation-status";
import { DISPLAY_STATUS_KEY, getPdfI18n } from "@/lib/pdf-i18n";
import { getPdfBranding } from "@/lib/pdf/branding";
import { amountHtml, escHtml, ltr, txt } from "@/lib/pdf/html";
import {
  orgName, pdfResponse, renderClosing, renderColumns, renderFacts, renderLetterhead, renderNote, renderParty,
  renderPdfDocument, renderRows, renderSection, renderSummary, renderTable, renderTerms, renderTotals,
  type StatusTone, type TotalsRow,
} from "@/lib/pdf/shell";

// Headless Chromium needs the Node runtime (not edge); allow time for cold-start launch.
export const runtime = "nodejs";
export const maxDuration = 60;

async function getActor() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { id: true, organizationId: true },
  });
  return dbUser?.organizationId ? dbUser : null;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // Access via a signed public share link (?t=) OR an authenticated session.
  const share = verifyShareFromRequest(req, "reservation", id);
  let organizationId: string;
  if (share) {
    organizationId = share.org;
  } else {
    const actor = await getActor();
    if (!actor) return new Response("Unauthorized", { status: 401 });
    organizationId = actor.organizationId!;
  }

  const r = await prisma.reservation.findUnique({
    where: { id },
    include: {
      tenant: true,
      unit: { include: { property: { select: { id: true, name: true } } } },
      reservationUnits: {
        include: {
          unit: { include: { property: { select: { id: true, name: true } } } },
        },
      },
      payments: { orderBy: { date: "asc" } },
      charges: true,
    },
  });

  if (!r || r.tenant.organizationId !== organizationId) {
    return new Response("Reservation not found", { status: 404 });
  }

  const [brand, i18n] = await Promise.all([getPdfBranding(organizationId, { stamp: r.status !== "CANCELLED" && r.status !== "NO_SHOW" }), getPdfI18n()]);
  const { t, bi, biCur, code } = i18n;
  const statusKey = DISPLAY_STATUS_KEY[getDisplayStatus(r.status as StoredStatus, r.startDate, r.endDate).label];

  // ── Merge units (legacy + junction table) ─────────────────────────────────
  const seen = new Set<string>();
  const units: {
    name: string; unitType: string; propertyName: string;
    rateAmount: string; nights: number; subtotal: string;
    rateType: string; seasonalPriceName: string | null;
  }[] = [];

  if (r.unit) {
    const ru = r.reservationUnits.find((x) => x.unitId === r.unit!.id);
    seen.add(r.unit.id);
    units.push({
      name: r.unit.name, unitType: r.unit.unitType,
      propertyName: r.unit.property.name,
      rateAmount: ru ? ru.rateAmount.toString() : "0",
      nights: ru?.nights ?? r.totalNights,
      subtotal: ru ? ru.subtotal.toString() : Number(r.grandTotal).toFixed(3),
      rateType: ru?.rateType ?? r.rateType,
      seasonalPriceName: ru?.seasonalPriceName ?? null,
    });
  }
  for (const ru of r.reservationUnits) {
    if (!seen.has(ru.unitId)) {
      seen.add(ru.unitId);
      units.push({
        name: ru.unit.name, unitType: ru.unit.unitType,
        propertyName: ru.unit.property.name,
        rateAmount: ru.rateAmount.toString(), nights: ru.nights,
        subtotal: ru.subtotal.toString(), rateType: ru.rateType,
        seasonalPriceName: ru.seasonalPriceName,
      });
    }
  }

  const tenant     = r.tenant;
  const number     = r.reservationNumber ?? r.id.slice(0, 8).toUpperCase();
  const monthly    = r.rateType === "monthly";
  const grandTotal = Number(r.grandTotal ?? r.totalPrice ?? 0);
  const amountPaid = Number(r.amountPaid ?? 0);
  const balanceDue = Math.max(0, grandTotal - amountPaid);
  const cancelled  = r.status === "CANCELLED" || r.status === "NO_SHOW";

  const statusTone: StatusTone =
    cancelled ? "danger" :
    r.status === "COMPLETED" ? "neutral" :
    statusKey === "overstay" || statusKey === "overdueArrival" ? "danger" :
    statusKey === "arrivingToday" || statusKey === "dueCheckout" ? "warning" : "success";

  const duration = monthly
    ? t("pdfs.reservation.duration.months", { count: Math.round(r.totalNights / 30) })
    : t("pdfs.reservation.duration.nights", { count: r.totalNights });

  // Taxes inside the price are information under the total, not additions to it.
  const taxes: TotalsRow[] = taxRows(r).map((x) => ({ label: bi(`vatLabels.${x.label}`), amount: x.amount }));
  const totals: TotalsRow[] = [
    ...(units.length > 1 || r.charges.length > 0 || Number(r.discountAmount) > 0 || (taxes.length > 0 && !r.vatInclusive)
      ? [{ label: bi("invoices.print.subtotal"), amount: units.reduce((sum, u) => sum + Math.round(Number(u.subtotal) * 1000), 0) / 1000 }]
      : []),
    ...r.charges.map((c) => ({ label: { a: c.description, b: "" }, amount: Number(c.amount) })),
    ...(Number(r.discountAmount) > 0 ? [{ label: bi("pdfs.reservation.discount"), amount: -Number(r.discountAmount) }] : []),
    ...(r.vatInclusive ? [] : taxes),
    { label: bi("pdfs.reservation.grandTotal"), amount: grandTotal, kind: "grand" },
    ...(r.vatInclusive ? taxes : []),
    ...(amountPaid > 0 ? [{ label: bi("pdfs.reservation.totalPaid"), amount: -amountPaid }] : []),
    ...(cancelled ? [] : [{ label: bi(balanceDue === 0 ? "pdfs.reservation.fullyPaid" : "pdfs.reservation.balanceDue"), amount: balanceDue, kind: "due" as const }]),
  ];

  const actual = (d: Date | null) => (d ? escHtml(t("pdfs.reservation.actual", { date: i18n.dateShort(d) })) : undefined);

  const html = renderPdfDocument({
    i18n,
    brand,
    title: number,
    footerNote: t("pdfs.common.printed", { date: i18n.dateShort(new Date()) }),
    watermark: r.status === "CANCELLED" ? bi("reservations.statuses.cancelled") : undefined,
    body: [
      renderLetterhead({ brand, i18n, title: bi("pdfs.reservation.title"), status: { label: t(`reservations.statuses.${statusKey}`), tone: statusTone } }),
      renderFacts(i18n, [
        { label: bi("invoices.print.refNo"), html: ltr(number) },
        { label: bi("pdfs.reservation.fields.checkIn"), html: escHtml(i18n.dateDay(r.startDate)), sub: actual(r.actualCheckIn) },
        { label: bi("pdfs.reservation.fields.checkOut"), html: escHtml(i18n.dateDay(r.endDate)), sub: actual(r.actualCheckOut) },
        { label: bi("pdfs.reservation.fields.duration"), html: escHtml(duration) },
      ]),
      renderSection(i18n, bi("pdfs.reservation.sections.guestInfo"), renderColumns(
        `<div>${renderParty(tenant)}</div>`,
        `<div>${renderRows(i18n, [
          { label: bi("pdfs.reservation.fields.phone"), html: tenant.phone && ltr(tenant.phone) },
          { label: bi("pdfs.common.email"), html: tenant.email && ltr(tenant.email) },
          { label: tenant.idType && i18n.has(`tenants.idTypes.${tenant.idType}`) ? bi(`tenants.idTypes.${tenant.idType}`) : bi("pdfs.common.idNumber"), html: tenant.idNumber && ltr(tenant.idNumber) },
          { label: bi("pdfs.reservation.fields.nationality"), html: tenant.nationality && escHtml(code("tenants.form.nationalityLabels", tenant.nationality)) },
        ])}</div>`,
      )),
      renderSection(i18n, bi("pdfs.reservation.sections.units"), renderTable(i18n, {
        columns: [
          { header: bi("pdfs.reservation.table.unit") },
          { header: bi("pdfs.reservation.table.property") },
          { header: bi("pdfs.reservation.table.type") },
          { header: bi(monthly ? "pdfs.reservation.fields.duration" : "pdfs.reservation.table.nights"), align: "end" },
          { header: bi("pdfs.reservation.table.rate"), align: "end" },
          { header: bi("pdfs.reservation.table.subtotal"), align: "end" },
        ],
        rows: units.map((u) => ({
          cells: [
            `<strong>${txt(u.name)}</strong>${u.seasonalPriceName ? `<div class="sub">${txt(u.seasonalPriceName)}</div>` : ""}`,
            txt(u.propertyName),
            escHtml(code("reservations.detail.unitTypes", u.unitType)),
            monthly ? escHtml(duration) : ltr(u.nights),
            amountHtml(Number(u.rateAmount)),
            amountHtml(Number(u.subtotal)),
          ],
        })),
      })),
      renderSummary(
        brand.showNotes && r.notes ? renderNote(i18n, bi("pdfs.reservation.sections.notes"), r.notes) : "",
        renderTotals(i18n, totals),
      ),
      r.payments.length > 0
        ? renderSection(i18n, bi("pdfs.reservation.paymentsReceived"), renderTable(i18n, {
            dense: true,
            columns: [
              { header: bi("invoices.print.paymentDate"), width: "24%" },
              { header: bi("invoices.print.paymentMethod") },
              { header: bi("invoices.print.paymentReference") },
              { header: biCur("invoices.print.paymentAmount"), width: "20%", align: "end" },
            ],
            rows: r.payments.map((p) => ({
              cells: [
                escHtml(i18n.dateShort(p.date)),
                escHtml(`${code("payments.methods", p.method)}${p.isRefund ? ` ${t("pdfs.common.refundSuffix")}` : ""}`),
                p.reference ? ltr(p.reference) : "—",
                amountHtml(p.isRefund ? -Number(p.amount) : Number(p.amount)),
              ],
            })),
          }))
        : "",
      renderTerms(i18n, brand.reservationTerms),
      renderClosing({
        brand,
        i18n,
        message: bi("pdfs.reservation.footer.thankYou", { name: orgName(brand, i18n.locale) }, { name: orgName(brand, i18n.otherLocale) }),
        signatures: [{ label: bi("pdfs.reservation.signatures.guestSignature") }, { label: bi("pdfs.common.authorizedSignature"), stamp: brand.stamp }],
      }),
    ],
  });

  return pdfResponse(html, `reservation-${number}`);
}
