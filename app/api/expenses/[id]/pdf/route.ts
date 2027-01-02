import { NextRequest } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { prisma } from "@/lib/prisma";
import { ownExpensesOnly } from "@/lib/access";
import { getPdfI18n } from "@/lib/pdf-i18n";
import { getPdfBranding } from "@/lib/pdf/branding";
import { amountHtml, escHtml, ltr, txt } from "@/lib/pdf/html";
import {
  pdfResponse, renderAlert, renderAmountInWords, renderClosing, renderColumns, renderFacts, renderLetterhead,
  renderNote, renderPdfDocument, renderRows, renderSection, renderSteps,
  type StatusTone, type Step,
} from "@/lib/pdf/shell";

// Headless Chromium needs the Node runtime (not edge); allow time for cold-start launch.
export const runtime = "nodejs";
export const maxDuration = 60;

const fullName = (u: { firstName: string | null; lastName: string | null } | null) =>
  [u?.firstName, u?.lastName].filter(Boolean).join(" ");

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { organizationId: true, role: true },
  });
  if (!dbUser?.organizationId) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;

  const expense = await prisma.expense.findUnique({
    where: { id },
    include: {
      category: true,
      property: { select: { id: true, name: true } },
      vendor: { select: { name: true } },
      submittedBy: { select: { firstName: true, lastName: true } },
      reviewedBy:  { select: { firstName: true, lastName: true } },
      processedBy: { select: { firstName: true, lastName: true } },
    },
  });

  if (!expense || expense.organizationId !== dbUser.organizationId) {
    return new Response("Expense not found", { status: 404 });
  }
  // STAFF can only access their own expenses (mirror the detail page).
  if (expense.submittedById !== user.id && (await ownExpensesOnly())) {
    return new Response("Forbidden", { status: 403 });
  }

  const [brand, i18n] = await Promise.all([getPdfBranding(expense.organizationId), getPdfI18n()]);
  const { t, bi, code } = i18n;

  const amount = Number(expense.amount);
  const status = expense.status; // PENDING | APPROVED | REJECTED | PROCESSED
  const tone: Record<string, StatusTone> = { PROCESSED: "success", APPROVED: "info", PENDING: "warning", REJECTED: "danger" };
  const { name, nameAr } = expense.category;
  const category = i18n.locale === "ar" ? nameAr || name : name;

  const step = (key: string, who: string, at: Date | null, state: Step["state"]): Step => ({
    label: t(`expenses.detail.timeline.${key}`), sub: [who, at ? i18n.dateTime(at) : ""], state,
  });
  const rejected = status === "REJECTED";
  const steps: Step[] = [
    step("submitted", fullName(expense.submittedBy), expense.submittedAt, "done"),
    rejected ? step("rejected", fullName(expense.reviewedBy), expense.reviewedAt, "rejected")
      : status === "PENDING" ? step("awaitingReview", "", null, "pending")
      : step("approved", fullName(expense.reviewedBy), expense.reviewedAt, "done"),
    ...(rejected ? [] : [
      status === "PROCESSED" ? step("processed", fullName(expense.processedBy), expense.processedAt, "done") : step("awaitingProcessing", "", null, "pending"),
    ]),
  ];

  const html = renderPdfDocument({
    i18n,
    brand,
    title: expense.expenseNumber,
    body: [
      renderLetterhead({ brand, i18n, title: bi("pdfs.common.titles.expenseVoucher"), status: { label: t(`expenses.statusFull.${status}`), tone: tone[status] ?? "neutral" } }),
      renderFacts(i18n, [
        { label: bi("expenses.print.voucherNo"), html: ltr(expense.expenseNumber) },
        { label: bi("expenses.print.issueDate"), html: escHtml(i18n.dateShort(expense.submittedAt)) },
        { label: bi("expenses.detail.amountLabel"), html: `${amountHtml(amount)} ${escHtml(t("pdfs.common.omr"))}`, big: true },
      ]),
      renderSection(i18n, bi("expenses.detail.detailsHeading"), renderRows(i18n, [
        { label: bi("expenses.detail.descriptionLabel"), html: txt(expense.description) },
      ]) + renderColumns(
        `<div>${renderRows(i18n, [
          { label: bi("expenses.detail.categoryLabel"), html: txt(category) },
          { label: bi("expenses.detail.buildingLabel"), html: txt(expense.property.name) },
          { label: bi("expenses.detail.vendorLabel"), html: expense.vendor && txt(expense.vendor.name) },
        ])}</div>`,
        `<div>${renderRows(i18n, [
          { label: bi("invoices.print.paymentMethod"), html: status === "PROCESSED" && expense.paymentMethod ? escHtml(code("expenses.detail.paymentMethods", expense.paymentMethod)) : null },
          { label: bi("invoices.print.paymentReference"), html: expense.bankReference && ltr(expense.bankReference) },
        ])}</div>`,
      )),
      `<section class="sec">${renderAmountInWords(i18n, amount)}</section>`,
      brand.showNotes && expense.notes ? renderNote(i18n, bi("expenses.detail.notesLabel"), expense.notes) : "",
      brand.showNotes && expense.processingNotes ? renderNote(i18n, bi("expenses.print.processingHeading"), expense.processingNotes) : "",
      rejected && expense.rejectionReason ? renderAlert(i18n, bi("expenses.print.rejectionHeading"), expense.rejectionReason) : "",
      renderSection(i18n, bi("expenses.detail.workflowHeading"), renderSteps(steps)),
      renderClosing({
        brand,
        i18n,
        signatures: [
          { label: bi("pdfs.common.preparedBy"), name: fullName(expense.submittedBy) },
          { label: bi("pdfs.common.approvedBy"), name: rejected ? "" : fullName(expense.reviewedBy) },
          { label: bi("pdfs.common.receivedBy"), name: "" },
        ],
      }),
    ],
  });

  return pdfResponse(html, `expense-${expense.expenseNumber}`);
}
