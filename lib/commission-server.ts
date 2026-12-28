import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  BROKER_PAY_PLANS, brokerDues, computeCommission, netRent, parseCommissionValue, parsePercent, rentAfterCredit,
  type BrokerPayPlan, type CommissionTerms, type CommissionType,
} from "@/lib/commission";
import { invoiceLineRevenue, ratesOf, spreadDiscount, sumTaxes } from "@/lib/vat";

type Db = Prisma.TransactionClient;

/** Commission as sent by the booking form / commission editor. */
export interface CommissionInput {
  channelRate?: unknown;
  brokerId?: string | null;
  brokerType?: string;
  brokerValue?: unknown;
  /** Monthly stays only; the organisation's default when left out. */
  brokerPlan?: string;
}

export class CommissionInputError extends Error {}

/**
 * Validate commission input and return the Reservation columns to store. With no
 * input (website bookings, CSV import) the source's default percent applies.
 */
export async function resolveCommissionTerms(
  organizationId: string,
  source: string,
  rateType: string,
  input?: CommissionInput | null,
) {
  let channelRate: number;
  if (input?.channelRate === undefined || input.channelRate === null) {
    const row = await prisma.channelCommission.findUnique({
      where: { organizationId_source: { organizationId, source } },
      select: { rate: true },
    });
    channelRate = Number(row?.rate ?? 0);
  } else {
    const parsed = parsePercent(input.channelRate);
    if (parsed === null) throw new CommissionInputError("Channel commission must be between 0 and 100%.");
    channelRate = parsed;
  }

  const none = {
    channelCommissionRate: channelRate,
    brokerId: null as string | null,
    brokerCommissionType: "PERCENT" as CommissionType,
    brokerCommissionValue: 0,
    brokerPayPlan: "CHECKOUT" as BrokerPayPlan,
  };
  if (!input?.brokerId) return none;

  const broker = await prisma.broker.findFirst({
    where: { id: String(input.brokerId), organizationId },
    select: { id: true },
  });
  if (!broker) throw new CommissionInputError("Broker not found.");
  const type: CommissionType = input.brokerType === "FIXED" ? "FIXED" : "PERCENT";
  const value = parseCommissionValue(type, input.brokerValue);
  if (value === null) throw new CommissionInputError("Broker commission is not a valid amount.");
  let plan: BrokerPayPlan = "CHECKOUT";
  if (rateType.toLowerCase() === "monthly") {
    if (input.brokerPlan === undefined) {
      plan = (await prisma.organization.findUniqueOrThrow({
        where: { id: organizationId }, select: { brokerMonthlyPlan: true },
      })).brokerMonthlyPlan;
    } else if ((BROKER_PAY_PLANS as readonly string[]).includes(input.brokerPlan)) {
      plan = input.brokerPlan as BrokerPayPlan;
    } else throw new CommissionInputError("Broker payment plan is not valid.");
    if (plan === "MONTHLY" && type === "FIXED")
      throw new CommissionInputError("A broker paid every month needs a percent, not a fixed amount.");
  }
  return { ...none, brokerId: broker.id, brokerCommissionType: type, brokerCommissionValue: value, brokerPayPlan: plan };
}

/** Every Reservation field commission is calculated from. */
export const COMMISSION_SELECT = {
  status: true, totalAmount: true, discountAmount: true, taxAmount: true, serviceCharge: true, tourismFee: true,
  vatInclusive: true, vatOnFees: true, grandTotal: true,
  channelCommissionRate: true, brokerId: true,
  brokerCommissionType: true, brokerCommissionValue: true,
  returns: { where: { status: "active" }, select: { returnAmount: true } },
  rateType: true, brokerPayPlan: true,
  startDate: true, endDate: true, actualCheckIn: true, actualCheckOut: true,
  invoices: {
    where: { status: { notIn: ["CANCELLED", "VOID"] } },
    select: {
      status: true, issueDate: true, monthNumber: true, totalAmount: true, creditedAmount: true,
      discountAmount: true, vatInclusive: true,
      lineItems: { select: { category: true, lineTotal: true, vatAmount: true, serviceAmount: true, tourismAmount: true } },
    },
  },
  reservationUnits: { select: { rateAmount: true, vatRate: true, serviceRate: true, tourismRate: true, subtotal: true, effectiveCheckIn: true } },
} satisfies Prisma.ReservationSelect;

type CommissionRow = {
  totalAmount: unknown; discountAmount: unknown; taxAmount: unknown; serviceCharge: unknown; tourismFee: unknown;
  vatInclusive: boolean; vatOnFees: boolean; grandTotal: unknown;
  channelCommissionRate: unknown; brokerId: string | null;
  brokerCommissionType: CommissionType; brokerCommissionValue: unknown;
  returns: { returnAmount: unknown }[];
  status: string; rateType: string; brokerPayPlan: BrokerPayPlan;
  startDate: Date; endDate: Date; actualCheckIn: Date | null; actualCheckOut: Date | null;
  invoices: {
    status: string; issueDate: Date; monthNumber: number | null; totalAmount: unknown; creditedAmount: unknown;
    discountAmount: unknown; vatInclusive: boolean;
    lineItems: { category: string; lineTotal: unknown; vatAmount: unknown; serviceAmount: unknown; tourismAmount: unknown }[];
  }[];
  reservationUnits: { rateAmount: unknown; vatRate: unknown; serviceRate: unknown; tourismRate: unknown; effectiveCheckIn: Date | null }[];
};

const sumBaisa = (xs: number[]) => xs.reduce((s, x) => s + Math.round(x * 1000), 0);

/** The broker's commission on a booking as dated amounts. */
function duesOf(r: CommissionRow, basis: number) {
  if (!r.brokerId) return [];
  const invoices = r.invoices
    .filter((i) => i.status !== "CANCELLED" && i.status !== "VOID")
    .map((i) => {
      const amounts = invoiceLineRevenue(i);
      return { ...i, rent: sumBaisa(amounts.filter((_, n) => i.lineItems[n].category === "ROOM_CHARGE")) / 1000 };
    });
  // As invoiced once there is an invoice; until then, from the booked rate.
  const first = invoices.find((i) => i.monthNumber === 1);
  const booked = () => sumBaisa(r.reservationUnits.filter((u) => !u.effectiveCheckIn).map((u) => netRent({
    rent: Number(u.rateAmount), ...ratesOf(u), vatInclusive: r.vatInclusive, vatOnFees: r.vatOnFees,
    subtotal: Number(r.totalAmount), discount: Number(r.discountAmount),
  }))) / 1000;
  return brokerDues({
    status: r.status,
    plan: r.rateType.toLowerCase() === "monthly" ? r.brokerPayPlan : "CHECKOUT",
    type: r.brokerCommissionType, value: Number(r.brokerCommissionValue),
    basis,
    checkIn: r.actualCheckIn ?? r.startDate, checkOut: r.actualCheckOut ?? r.endDate,
    firstMonthRent: first?.rent ?? booked(),
    invoices: invoices.map((i) => ({
      draft: i.status === "DRAFT", date: i.issueDate,
      rent: rentAfterCredit(i.rent, Number(i.totalAmount), Number(i.creditedAmount)),
    })),
  });
}

export function reservationCommission(r: CommissionRow) {
  const terms: CommissionTerms = {
    channelRate: Number(r.channelCommissionRate),
    brokerId: r.brokerId,
    brokerType: r.brokerCommissionType,
    brokerValue: Number(r.brokerCommissionValue),
  };
  const { basis, channel } = computeCommission({
    subtotal: Number(r.totalAmount),
    discount: Number(r.discountAmount),
    tax: sumTaxes(r),
    vatInclusive: r.vatInclusive,
    grandTotal: Number(r.grandTotal),
    returned: sumBaisa(r.returns.map((x) => Number(x.returnAmount))) / 1000,
  }, terms);
  const dues = duesOf(r, basis);
  return {
    terms, basis, channel, dues,
    plan: r.rateType.toLowerCase() === "monthly" ? r.brokerPayPlan : ("CHECKOUT" as BrokerPayPlan),
    /** Everything the broker earns on the booking, and the part owed by now. */
    broker: sumBaisa(dues.map((d) => d.amount)) / 1000,
    brokerOwed: sumBaisa(dues.filter((d) => d.date).map((d) => d.amount)) / 1000,
  };
}

export interface CommissionShare { propertyId: string; propertyName: string; channelBasis: number; brokerBasis: number; channel: number; broker: number }

/**
 * Commission that became owed in [from, toExclusive), one row per booking and
 * date, split over the booking's buildings in proportion to their accommodation.
 */
export async function loadPayableCommissions(params: {
  orgId: string; from: Date; toExclusive: Date; propertyId?: string;
}) {
  const { orgId, from, toExclusive, propertyId } = params;
  const window = { gte: from, lt: toExclusive };
  const rows = await prisma.reservation.findMany({
    where: {
      organizationId: orgId,
      AND: [
        { OR: [{ channelCommissionRate: { gt: 0 } }, { brokerId: { not: null } }] },
        { OR: [
          { status: "COMPLETED", OR: [{ actualCheckOut: window }, { actualCheckOut: null, endDate: window }] },
          {
            brokerId: { not: null }, brokerPayPlan: "FIRST_MONTH", status: { in: ["CHECKED_IN", "COMPLETED"] },
            OR: [{ actualCheckIn: window }, { actualCheckIn: null, startDate: window }],
          },
          { brokerId: { not: null }, brokerPayPlan: "MONTHLY", invoices: { some: { issueDate: window } } },
        ] },
        ...(propertyId ? [{ reservationUnits: { some: { unit: { propertyId } } } }] : []),
      ],
    },
    select: {
      ...COMMISSION_SELECT,
      id: true, source: true,
      broker: { select: { name: true, nameAr: true } },
      reservationUnits: { select: { ...COMMISSION_SELECT.reservationUnits.select, unit: { select: { property: { select: { id: true, name: true } } } } } },
    },
  });

  const inWindow = (d: Date | null) => !!d && d >= from && d < toExclusive;
  return rows.flatMap((r) => {
    const c = reservationCommission(r);
    const checkOut = r.actualCheckOut ?? r.endDate;
    const channelDue = r.status === "COMPLETED" && c.channel > 0 && inWindow(checkOut);

    // Amounts owed on the same day (channel and broker at check-out) form one row.
    const byDay = new Map<string, { date: Date; channelBasis: number; brokerBasis: number; channel: number; broker: number }>();
    const at = (date: Date) => {
      const key = date.toISOString().slice(0, 10);
      const e = byDay.get(key) ?? { date, channelBasis: 0, brokerBasis: 0, channel: 0, broker: 0 };
      byDay.set(key, e);
      return e;
    };
    if (channelDue) { const e = at(checkOut); e.channelBasis = c.basis; e.channel = c.channel; }
    for (const d of c.dues) {
      if (!d.date || !inWindow(d.date)) continue;
      const e = at(d.date);
      e.brokerBasis = sumBaisa([e.brokerBasis, d.basis]) / 1000;
      e.broker = sumBaisa([e.broker, d.amount]) / 1000;
    }

    const weights = r.reservationUnits.map((u) => Number(u.subtotal));
    return [...byDay.values()].map((e) => {
      const split = (amount: number) => spreadDiscount(weights, amount);
      const [channelBasis, brokerBasis, channel, broker] = [split(e.channelBasis), split(e.brokerBasis), split(e.channel), split(e.broker)];
      const shares: CommissionShare[] = r.reservationUnits.map((u, i) => ({
        propertyId: u.unit.property.id, propertyName: u.unit.property.name,
        channelBasis: channelBasis[i], brokerBasis: brokerBasis[i], channel: channel[i], broker: broker[i],
      })).filter((s) => !propertyId || s.propertyId === propertyId);
      return {
        id: r.id, source: r.source, date: e.date,
        brokerId: r.brokerId, brokerName: r.broker?.name ?? null, brokerNameAr: r.broker?.nameAr ?? null,
        shares,
      };
    });
  });
}

/**
 * Per broker: commission payable (owed by now), upcoming (not owed yet), paid, and the balance owed. Negative balance = paid more than is now owed.
 */
export async function loadBrokerBalances(orgId: string, brokerId?: string, db: Db = prisma) {
  const [bookings, payouts] = await Promise.all([
    db.reservation.findMany({
      where: {
        organizationId: orgId,
        brokerId: brokerId ?? { not: null },
        status: { in: ["PENDING", "CONFIRMED", "CHECKED_IN", "COMPLETED"] },
      },
      select: COMMISSION_SELECT,
    }),
    db.brokerPayout.groupBy({
      by: ["brokerId"],
      where: { organizationId: orgId, cancelledAt: null, ...(brokerId ? { brokerId } : {}) },
      _sum: { amount: true },
    }),
  ]);

  const out = new Map<string, { payable: number; upcoming: number; paid: number; balance: number; bookings: number }>();
  const get = (id: string) => {
    let b = out.get(id);
    if (!b) { b = { payable: 0, upcoming: 0, paid: 0, balance: 0, bookings: 0 }; out.set(id, b); }
    return b;
  };
  for (const r of bookings) {
    const b = get(r.brokerId!);
    b.bookings++;
    const c = reservationCommission(r);
    b.payable += sumBaisa([c.brokerOwed]);
    b.upcoming += sumBaisa([c.broker, -c.brokerOwed]);
  }
  for (const p of payouts) get(p.brokerId).paid = sumBaisa([Number(p._sum.amount ?? 0)]);
  for (const b of out.values()) {
    b.balance = (b.payable - b.paid) / 1000;
    b.payable /= 1000; b.upcoming /= 1000; b.paid /= 1000;
  }
  return out;
}

export const NO_BALANCE = { payable: 0, upcoming: 0, paid: 0, balance: 0, bookings: 0 };
