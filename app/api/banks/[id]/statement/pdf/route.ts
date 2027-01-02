import { NextRequest, NextResponse } from "next/server";
import { requireOrgUser } from "@/lib/tenant";
import { forbiddenIfNo } from "@/lib/access";
import { getBankStatement } from "@/lib/bank-statement";
import { getPdfI18n } from "@/lib/pdf-i18n";
import { getPdfBranding } from "@/lib/pdf/branding";
import { amountHtml, escHtml, ltr, txt } from "@/lib/pdf/html";
import {
  pdfResponse, renderClosing, renderFacts, renderLetterhead, renderPdfDocument, renderRows, renderTable,
} from "@/lib/pdf/shell";

// Headless Chromium needs the Node runtime.
export const runtime = "nodejs";

function parseDate(s: string | null, fallback: Date): Date {
  if (!s) return fallback;
  const d = new Date(s);
  return isNaN(d.getTime()) ? fallback : d;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await forbiddenIfNo("banks", "VIEW");
  if (denied) return denied;
  let orgUser;
  try { orgUser = await requireOrgUser(); } catch { return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); }

  const { id } = await params;
  const sp = new URL(req.url).searchParams;
  const now = new Date();
  const from = parseDate(sp.get("from"), new Date(now.getFullYear(), now.getMonth(), 1));
  const to = parseDate(sp.get("to"), now);
  to.setHours(23, 59, 59, 999);

  const stmt = await getBankStatement({ orgId: orgUser.organizationId, bankAccountId: id, from, to });
  if (!stmt) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const [brand, i18n] = await Promise.all([getPdfBranding(orgUser.organizationId), getPdfI18n()]);
  const { t, bi, code } = i18n;
  const S = "settings.banks.statement";

  const { account } = stmt;
  const currency = account.currency === "OMR" ? t("pdfs.common.omr") : account.currency;
  const money = (n: number) => `${amountHtml(n)} ${escHtml(currency)}`;
  const accountName = [account.bankName, account.label].filter(Boolean).join(", ");

  const html = renderPdfDocument({
    i18n,
    brand,
    title: accountName,
    footerNote: t("pdfs.common.printed", { date: i18n.dateShort(now) }),
    body: [
      renderLetterhead({ brand, i18n, title: bi("pdfs.common.titles.bankStatement") }),
      `<section class="sec">${renderRows(i18n, [
        { label: bi("pdfs.common.account"), html: `<strong>${escHtml(accountName)}</strong>` },
        { label: bi("pdfs.common.accountNumber"), html: account.accountNumber && ltr(account.accountNumber) },
        { label: bi("pdfs.ledger.labels.period"), html: escHtml(`${i18n.dayOnly(stmt.from)} – ${i18n.dayOnly(stmt.to)}`) },
      ])}</section>`,
      renderFacts(i18n, [
        { label: bi(`${S}.opening`), html: money(stmt.openingBalance), big: true },
        { label: bi(`${S}.totalIn`), html: money(stmt.totalIn), big: true },
        { label: bi(`${S}.totalOut`), html: money(stmt.totalOut), big: true },
        { label: bi(`${S}.closing`), html: money(stmt.closingBalance), big: true },
      ]),
      `<section class="sec">${renderTable(i18n, {
        dense: true,
        columns: [
          { header: bi(`${S}.col.date`), width: "13%" },
          { header: bi(`${S}.col.type`), width: "14%" },
          { header: bi(`${S}.col.description`) },
          { header: bi(`${S}.col.in`), width: "13%", align: "end" },
          { header: bi(`${S}.col.out`), width: "13%", align: "end" },
          { header: bi(`${S}.col.balance`), width: "14%", align: "end" },
        ],
        rows: [
          { kind: "opening", cells: [{ html: escHtml(t(`${S}.openingRow`)), colSpan: 5 }, amountHtml(stmt.openingBalance)] },
          ...stmt.rows.map((r) => ({
            cells: [
              escHtml(i18n.dateShort(r.date)),
              escHtml(code(`${S}.types`, r.type)),
              txt(r.description ?? "—"),
              r.amount > 0 ? amountHtml(r.amount) : "",
              r.amount < 0 ? amountHtml(-r.amount) : "",
              amountHtml(r.balance),
            ],
          })),
          ...(stmt.rows.length ? [] : [{ cells: [{ html: escHtml(t(`${S}.empty`)), colSpan: 6 }] }]),
          { kind: "total", cells: [{ html: escHtml(t(`${S}.closing`)), colSpan: 3 }, amountHtml(stmt.totalIn), amountHtml(stmt.totalOut), amountHtml(stmt.closingBalance)] },
        ],
      })}</section>`,
      renderClosing({ brand, i18n }),
    ],
  });

  return pdfResponse(html, `bank-statement-${account.bankName.replace(/\s+/g, "-")}`);
}
