import { NextRequest, NextResponse } from "next/server";
import { forbiddenIfNo } from "@/lib/access";
import { requireOrgUser } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { manualLineVatRate, recalcInvoiceTotals } from "@/lib/vat-server";

function ser(obj: unknown): unknown {
  return JSON.parse(
    JSON.stringify(obj, (_, v) =>
      v != null && typeof v === "object" && typeof (v as { toFixed?: unknown }).toFixed === "function"
        ? Number(v)
        : v,
    ),
  );
}

// ── POST /api/invoices/[id]/line-items — add line item ────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const __denied = await forbiddenIfNo("invoices", "CREATE");
  if (__denied) return __denied;
  let orgUser;
  try {
    orgUser = await requireOrgUser();
  } catch (e: unknown) {
    return NextResponse.json(e, { status: 401 });
  }

  const { id } = await params;
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    select: {
      id: true, organizationId: true, status: true,
      lineItems: { select: { sortOrder: true } },
    },
  });

  if (!invoice || invoice.organizationId !== orgUser.organizationId) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  if (invoice.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Only draft invoices can be modified" },
      { status: 400 },
    );
  }

  let body: {
    description?: string;
    category?: string;
    quantity?: number;
    unitPrice?: number;
    unitId?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { description, category, quantity, unitPrice, unitId } = body;

  if (!description || quantity == null || unitPrice == null) {
    return NextResponse.json(
      { error: "description, quantity, and unitPrice are required" },
      { status: 400 },
    );
  }

  const qty       = Number(quantity);
  const price     = Number(unitPrice);
  const lineTotal = Math.round(qty * price * 1000) / 1000;

  const maxSort    = invoice.lineItems.reduce((m, i) => Math.max(m, i.sortOrder), 0);
  const sortOrder  = maxSort + 1;

  if (!Number.isFinite(lineTotal) || lineTotal < 0) {
    return NextResponse.json({ error: "quantity and unitPrice must be positive numbers" }, { status: 400 });
  }
  const vatRate = await manualLineVatRate(orgUser.organizationId, id, category ?? "ROOM_CHARGE");

  const lineItem = await prisma.invoiceLineItem.create({
    data: {
      invoiceId:     id,
      organizationId: orgUser.organizationId,
      description,
      category:      (category ?? "ROOM_CHARGE") as never,
      quantity:      qty,
      unitPrice:     price,
      lineTotal,
      vatRate,
      sortOrder,
      ...(unitId ? { unitId } : {}),
    },
  });

  await prisma.$transaction((tx) => recalcInvoiceTotals(tx, id));

  const updatedInvoice = await prisma.invoice.findUnique({
    where: { id },
    include: { lineItems: { orderBy: { sortOrder: "asc" } } },
  });

  return NextResponse.json({ lineItem: ser(lineItem), invoice: ser(updatedInvoice) }, { status: 201 });
}
