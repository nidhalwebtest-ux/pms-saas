import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getOrgId } from "@/lib/current-user";
import { forbiddenIfNo } from "@/lib/access";
import { parseTenantInput } from "@/lib/tenant-input";

// GET /api/tenants/[id]
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const orgId = await getOrgId();
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const tenant = await prisma.tenant.findUnique({
    where: { id },
    include: {
      reservations: {
        include: { unit: { include: { property: { select: { name: true } } } } },
        orderBy: { startDate: "desc" },
        take: 10,
      },
    },
  });

  if (!tenant || tenant.organizationId !== orgId)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ tenant });
}

// PUT /api/tenants/[id]
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await forbiddenIfNo("tenants", "EDIT");
  if (denied) return denied;
  const { id } = await params;
  const orgId = await getOrgId();
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const existing = await prisma.tenant.findUnique({
    where: { id },
    select: { organizationId: true, mergedIntoId: true, idDocumentFront: true, idDocumentBack: true },
  });
  if (!existing || existing.organizationId !== orgId || existing.mergedIntoId)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const input = parseTenantInput(await req.json().catch(() => null), orgId, existing);
  if (!input.ok) return NextResponse.json({ error: `Invalid value: ${input.field}` }, { status: 400 });
  const { data } = input;

  // Duplicate idNumber check (exclude self)
  if (data.idNumber) {
    const dup = await prisma.tenant.findFirst({
      where: { organizationId: orgId, idNumber: data.idNumber, mergedIntoId: null, NOT: { id } },
      select: { id: true },
    });
    if (dup) return NextResponse.json({ error: "ID number already in use." }, { status: 409 });
  }

  const tenant = await prisma.tenant.update({ where: { id }, data });

  return NextResponse.json({ tenant });
}
