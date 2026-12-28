"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSessionAccess } from "@/lib/access";
import { postBankTxn } from "@/lib/bank-ledger";
import { getOrCreateCashDrawer } from "@/lib/cash-drawer";
import { canAccessProperty, getSessionAccessibleProperties } from "@/lib/property-scope";
import { parseAmount, parseCommissionValue } from "@/lib/commission";
import { loadBrokerBalances, NO_BALANCE } from "@/lib/commission-server";

/** `error` is a key under the "brokers.errors" translations. */
export type BrokerResult = { ok: true; id: string } | { ok: false; error: string };
const fail = (error: string): BrokerResult => ({ ok: false, error });

/** Create (no id) or update a broker profile. */
export async function saveBroker(fd: FormData): Promise<BrokerResult> {
  const id = String(fd.get("id") ?? "").trim();
  const access = await getSessionAccess();
  if (!access?.can("brokers", id ? "EDIT" : "CREATE")) return fail("forbidden");
  const { organizationId } = access;

  const str = (k: string, max = 200) => String(fd.get(k) ?? "").trim().slice(0, max) || null;
  const name = str("name");
  if (!name || name.length < 2) return fail("nameRequired");
  const commissionType = fd.get("commissionType") === "FIXED" ? "FIXED" as const : "PERCENT" as const;
  const commissionValue = parseCommissionValue(commissionType, fd.get("commissionValue") || "0");
  if (commissionValue === null) return fail(commissionType === "FIXED" ? "amountInvalid" : "percentInvalid");

  const data = {
    name, nameAr: str("nameAr"), phone: str("phone", 40), email: str("email"),
    notes: str("notes", 2000), commissionType, commissionValue,
    bankAccountName: str("bankAccountName"), bankName: str("bankName"), accountNumber: str("accountNumber", 60),
    isActive: fd.get("isActive") !== "false",
  };

  let savedId = id;
  if (id) {
    const { count } = await prisma.broker.updateMany({ where: { id, organizationId }, data });
    if (!count) return fail("notFound");
  } else {
    savedId = (await prisma.broker.create({ data: { ...data, organizationId } })).id;
  }
  revalidatePath("/dashboard/brokers", "layout");
  return { ok: true, id: savedId };
}

/** True when the building's cash day is already reconciled and locked. */
async function cashDayLocked(tx: Prisma.TransactionClient, organizationId: string, propertyId: string, date: Date) {
  const start = new Date(date); start.setHours(0, 0, 0, 0);
  const end = new Date(date); end.setHours(23, 59, 59, 999);
  return !!(await tx.cashierSession.findFirst({
    where: { organizationId, propertyId, status: "LOCKED", businessDate: { gte: start, lte: end } },
    select: { id: true },
  }));
}

export interface PayoutInput {
  brokerId: string;
  amount: string;
  method: "CASH" | "BANK_TRANSFER";
  bankAccountId?: string;
  propertyId?: string;
  reference?: string;
  notes?: string;
}

/** Pay a broker now: writes the payout and its bank / cash-drawer outflow together. */
export async function recordPayout(input: PayoutInput): Promise<BrokerResult> {
  const access = await getSessionAccess();
  if (!access?.canEdit("brokers")) return fail("forbidden");
  const { organizationId, userId } = access;

  const amount = parseAmount(input.amount);
  if (!amount) return fail("amountInvalid");
  const isCash = input.method === "CASH";
  if (!isCash && input.method !== "BANK_TRANSFER") return fail("generic");
  const reference = String(input.reference ?? "").trim().slice(0, 100) || null;
  const notes = String(input.notes ?? "").trim().slice(0, 1000) || null;

  const broker = await prisma.broker.findFirst({
    where: { id: String(input.brokerId), organizationId }, select: { id: true, name: true },
  });
  if (!broker) return fail("notFound");

  let propertyId: string | null = null;
  let bankAccountId: string | null = null;
  if (isCash) {
    const property = await prisma.property.findFirst({
      where: { id: String(input.propertyId ?? ""), organizationId }, select: { id: true },
    });
    if (!property || !canAccessProperty(await getSessionAccessibleProperties(), property.id)) return fail("buildingRequired");
    propertyId = property.id;
  } else {
    const bank = await prisma.bankAccount.findFirst({
      where: { id: String(input.bankAccountId ?? ""), organizationId, type: "BANK", isActive: true }, select: { id: true },
    });
    if (!bank) return fail("bankRequired");
    bankAccountId = bank.id;
  }

  try {
    const result = await prisma.$transaction(async (tx): Promise<BrokerResult> => {
      // Checked inside the serializable transaction, so a double click can't pay twice.
      const { balance } = (await loadBrokerBalances(organizationId, broker.id, tx)).get(broker.id) ?? NO_BALANCE;
      if (Math.round(amount * 1000) > Math.round(balance * 1000)) return fail("overBalance");

      const date = new Date();
      if (propertyId && (await cashDayLocked(tx, organizationId, propertyId, date))) return fail("dayLocked");
      const accountId = bankAccountId ?? (await getOrCreateCashDrawer(tx, organizationId, propertyId))!.id;

      const payout = await tx.brokerPayout.create({
        data: {
          organizationId, brokerId: broker.id, amount, date, method: input.method,
          bankAccountId, propertyId, reference, notes, createdById: userId,
        },
      });
      await postBankTxn(tx, {
        organizationId, bankAccountId: accountId, type: "EXPENSE_OUT", amount, date,
        description: `Broker commission: ${broker.name}`, reference,
        brokerPayoutId: payout.id, createdById: userId,
      });
      return { ok: true, id: payout.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (result.ok) revalidatePath("/dashboard/brokers", "layout");
    return result;
  } catch (err) {
    console.error("[recordPayout]", err);
    return fail("generic");
  }
}

/** Undo a payout recorded by mistake: keeps the record, removes the money movement. */
export async function cancelPayout(id: string): Promise<BrokerResult> {
  const access = await getSessionAccess();
  if (!access?.canDelete("brokers")) return fail("forbidden");
  const { organizationId, userId } = access;

  try {
    const result = await prisma.$transaction(async (tx): Promise<BrokerResult> => {
      const payout = await tx.brokerPayout.findFirst({
        where: { id: String(id), organizationId, cancelledAt: null },
        include: { ledgerEntry: { select: { matchedLine: { select: { id: true } } } } },
      });
      if (!payout) return fail("notFound");
      if (payout.ledgerEntry?.matchedLine) return fail("matched");
      if (payout.propertyId && (await cashDayLocked(tx, organizationId, payout.propertyId, payout.date))) return fail("dayLocked");

      await tx.bankTransaction.deleteMany({ where: { brokerPayoutId: payout.id, organizationId } });
      await tx.brokerPayout.update({ where: { id: payout.id }, data: { cancelledAt: new Date(), cancelledById: userId } });
      return { ok: true, id: payout.id };
    });
    if (result.ok) revalidatePath("/dashboard/brokers", "layout");
    return result;
  } catch (err) {
    console.error("[cancelPayout]", err);
    return fail("generic");
  }
}
