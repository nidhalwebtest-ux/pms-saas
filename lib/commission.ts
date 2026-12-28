/**
 * Commission engine: the single place commission is calculated (pure, no DB).
 *
 * A booking stores commission TERMS (percent / fixed), never amounts. Amounts
 * are calculated from the booking as it stands now, so moving, extending or
 * returning a stay can't leave a stale commission behind.
 *
 *   basis = accommodation − discount − returned nights, excluding VAT and fees
 *
 * Extra charges (cleaning, damage…) carry no commission. Channel commission is
 * payable once the guest checks out. A broker on a monthly stay can instead be
 * paid once from the first month's rent, or every month (BrokerPayPlan).
 * Cancelled bookings and no-shows owe nothing.
 *
 * Money is integer baisa and percents are basis points; no floating point.
 */

import { computeVat, sumTaxes, type LineRates, type PriceTerms } from "./vat";

/** Booking sources offered on the booking form and in commission settings. */
export const BOOKING_SOURCES = [
  "walk_in", "phone", "whatsapp", "website", "booking_com", "airbnb",
  "online", "agent", "referral", "returning", "corporate_contract",
] as const;

const SOURCE_ALIASES: Record<string, string> = {
  "booking.com": "booking_com", "booking": "booking_com", "بوكينج": "booking_com",
  "airbnb.com": "airbnb", "walk in": "walk_in", "walk-in": "walk_in", "زيارة مباشرة": "walk_in",
};

/** Map a typed source ("Booking.com") to its key; unknown text is kept as is. */
export function normalizeSource(raw: string): string {
  const key = raw.trim().toLowerCase();
  if ((BOOKING_SOURCES as readonly string[]).includes(key)) return key;
  return SOURCE_ALIASES[key] ?? raw.trim();
}

export type CommissionType = "PERCENT" | "FIXED";

export const BROKER_PAY_PLANS = ["FIRST_MONTH", "MONTHLY", "CHECKOUT"] as const;
export type BrokerPayPlan = (typeof BROKER_PAY_PLANS)[number];

export interface CommissionTerms {
  channelRate: number;
  brokerId: string | null;
  brokerType: CommissionType;
  /** Percent, or OMR per booking when FIXED. */
  brokerValue: number;
}

export interface CommissionBooking {
  /** Accommodation before discount, as priced. */
  subtotal: number;
  discount: number;
  /** VAT, service charge and tourism fee together. */
  tax: number;
  vatInclusive: boolean;
  /** The booking's final total; lower than the parts after an early check-out reduction. */
  grandTotal: number;
  /** Active returns, VAT and fees included. */
  returned: number;
}

const toBaisa = (omr: number) => Math.round(omr * 1000);
const toOMR = (baisa: number) => baisa / 1000;

/** a × b / c rounded half up, for non-negative integers (BigInt: products can pass 2^53). */
function mulDiv(a: number, b: number, c: number): number {
  const den = BigInt(c);
  return Number((BigInt(2) * BigInt(a) * BigInt(b) + den) / (BigInt(2) * den));
}

/** The amount commission is charged on, in OMR. */
export function commissionBasis(b: CommissionBooking): number {
  const net = toBaisa(b.subtotal) - toBaisa(b.discount);
  const tax = Math.max(0, toBaisa(b.tax));
  const gross = b.vatInclusive ? net : net + tax;
  if (gross <= 0) return 0;
  const final = Math.max(0, Math.min(gross - toBaisa(b.returned), toBaisa(b.grandTotal)));
  // Returns and reductions carry VAT and fees in the same proportion as the booking.
  return toOMR(mulDiv(final, Math.max(0, gross - tax), gross));
}

function percentOf(basis: number, percent: number): number {
  return mulDiv(basis, Math.round(percent * 100), 10_000);
}

export function computeCommission(booking: CommissionBooking, terms: CommissionTerms) {
  const basisOMR = commissionBasis(booking);
  const basis = toBaisa(basisOMR);
  const channel = percentOf(basis, terms.channelRate);
  const broker = !terms.brokerId ? 0
    : terms.brokerType === "FIXED"
      // A fixed fee can't exceed what the booking earned (e.g. fully returned stay).
      ? Math.min(toBaisa(terms.brokerValue), basis)
      : percentOf(basis, terms.brokerValue);
  return { basis: basisOMR, channel: toOMR(channel), broker: toOMR(broker) };
}

export interface BrokerSchedule {
  status: string;
  plan: BrokerPayPlan;
  type: CommissionType;
  value: number;
  /** Commission basis of the whole stay. */
  basis: number;
  checkIn: Date;
  checkOut: Date;
  /** First month's rent, net of VAT and discount. */
  firstMonthRent: number;
  /** Rent on each invoice not cancelled, net of VAT, discount and credits. */
  invoices: { draft: boolean; date: Date; rent: number }[];
}

/** One commission amount; `date` is when it became owed, null = not owed yet. */
export interface CommissionDue { date: Date | null; basis: number; amount: number }

/** What the broker earns on a booking, and when. */
export function brokerDues(s: BrokerSchedule): CommissionDue[] {
  if (s.status === "CANCELLED" || s.status === "NO_SHOW") return [];
  const whole = toBaisa(s.basis);
  const pct = (basis: number) => toOMR(percentOf(basis, s.value));

  if (s.plan === "MONTHLY") {
    if (s.invoices.length === 0) return [{ date: null, basis: s.basis, amount: pct(whole) }];
    return s.invoices
      .filter((i) => i.rent > 0 && !(i.draft && s.status === "COMPLETED"))
      .map((i) => ({ date: i.draft ? null : i.date, basis: i.rent, amount: pct(toBaisa(i.rent)) }));
  }

  const first = s.plan === "FIRST_MONTH";
  const base = first ? Math.min(toBaisa(s.firstMonthRent), whole) : whole;
  const owed = s.status === "COMPLETED" || (first && s.status === "CHECKED_IN");
  return [{
    date: owed ? (first ? s.checkIn : s.checkOut) : null,
    basis: toOMR(base),
    amount: s.type === "FIXED" ? toOMR(Math.min(toBaisa(s.value), whole)) : pct(base),
  }];
}

/** Rent net of VAT, fees and its share of the stay's discount. */
export function netRent(p: { rent: number; subtotal: number; discount: number } & LineRates & PriceTerms): number {
  const gross = toBaisa(p.rent), subtotal = toBaisa(p.subtotal);
  if (gross <= 0 || subtotal <= 0) return 0;
  const afterDiscount = mulDiv(gross, Math.max(0, subtotal - toBaisa(p.discount)), subtotal);
  if (!p.vatInclusive) return toOMR(afterDiscount);
  return toOMR(afterDiscount - toBaisa(sumTaxes(computeVat([{ ...p, amount: toOMR(afterDiscount) }], 0, p))));
}

/** Part of an invoice's rent left after return credits (credit is VAT included, like the total). */
export function rentAfterCredit(rent: number, total: number, credited: number): number {
  const t = toBaisa(total);
  if (t <= 0) return 0;
  return toOMR(mulDiv(Math.max(0, toBaisa(rent)), Math.max(0, t - toBaisa(credited)), t));
}

/** Parse a percent (0–100, 2 decimals). Null when invalid. */
export function parsePercent(raw: unknown): number | null {
  const s = String(raw ?? "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n <= 100 ? n : null;
}

/** Parse a non-negative OMR amount (3 decimals). Null when invalid. */
export function parseAmount(raw: unknown): number | null {
  const s = String(raw ?? "").trim();
  return /^\d{1,6}(\.\d{1,3})?$/.test(s) ? Number(s) : null;
}

export function parseCommissionValue(type: CommissionType, raw: unknown): number | null {
  return type === "FIXED" ? parseAmount(raw) : parsePercent(raw);
}
