import { NextRequest, NextResponse } from "next/server";
import { forbiddenIfNo } from "@/lib/access";
import { requireOrgUser } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { recalcInvoiceTotals } from "@/lib/vat-server";

function ser(obj: unknown): unknown {
  return JSON.parse(
    JSON.stringify(obj, (_, v) =>
      v != null && typeof v === "object" && typeof (v as { toFixed?: unknown }).toFixed === "function"
        ? Number(v)
        : v,
    ),
  );
}

// ── DELETE /api/invoices/[id]/line-items/[itemId] ─────────────────────────────

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> },
) {
  const __denied = await forbiddenIfNo("invoices", "CREATE");
  if (__denied) return __denied;
  let orgUser;
  try {
    orgUser = await requireOrgUser();
  } catch (e: unknown) {
    return NextResponse.json(e, { status: 401 });
  }

  const { id, itemId } = await params;

  // Verify invoice ownership
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    select: { id: true, organizationId: true, status: true },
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

  // Verify line item belongs to this invoice
  const lineItem = await prisma.invoiceLineItem.findUnique({
    where: { id: itemId },
    select: { id: true, invoiceId: true },
  });

  if (!lineItem || lineItem.invoiceId !== id) {
    return NextResponse.json({ error: "Line item not found" }, { status: 404 });
  }

  await prisma.$transaction(async (tx) => {
    await tx.invoiceLineItem.delete({ where: { id: itemId } });
    await recalcInvoiceTotals(tx, id);
  });

  const updatedInvoice = await prisma.invoice.findUnique({
    where: { id },
    include: { lineItems: { orderBy: { sortOrder: "asc" } } },
  });

  return NextResponse.json({ invoice: ser(updatedInvoice) });
}
