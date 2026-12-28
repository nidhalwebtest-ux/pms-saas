/**
 * VAT and tourism fees: the single place they are calculated.
 *
 * Money is computed in integer baisa (1 OMR = 1000 baisa) and rates in basis
 * points (5% = 500), so no floating-point arithmetic touches an amount.
 *
 * Rates are per LINE, because one invoice can mix treatments (exempt monthly rent
 * plus a taxable service, or units in differently-configured buildings).
 *
 *   service charge = net price × 8%      (paid out to staff)
 *   tourism fee    = net price × 4%      (paid to the Ministry of Tourism)
 *   VAT            = (net price + fees when vatOnFees) × 5%
 *
 * The net price is after discount. Fees are not charged on each other. None of
 * the three is company revenue.
 *
 *   vatInclusive: line amounts already contain all three → total = subtotal − discount
 *   otherwise:    they are added on top → total = subtotal − discount + all three
 *
 * A rate of 0 means exempt / turned off and leaves totals exactly as they were.
 *
 * Field names match the database columns, so rows can be passed straight in.
 */

export interface VatOrgSettings {
  vatEnabled: boolean;
  /** Percent, e.g. 5 for 5%. */
  vatRate: number;
  /** Prices contain VAT and fees (true) or they are added on top (false). */
  vatPricesInclude: boolean;
  serviceChargeEnabled: boolean;
  serviceChargeRate: number;
  tourismFeeEnabled: boolean;
  tourismFeeRate: number;
  vatOnFees: boolean;
}

export interface VatPropertySettings {
  vatOnDaily: boolean;
  vatOnMonthly: boolean;
  feesOnDaily: boolean;
  feesOnMonthly: boolean;
}

/** Percents charged on a line, e.g. 5 for 5%. */
export interface LineRates { vatRate: number; serviceRate: number; tourismRate: number }
/** Amounts contained in or added to a line. */
export interface LineTaxes { vatAmount: number; serviceAmount: number; tourismAmount: number }
/** How a booking or invoice was priced; snapshotted on it. */
export interface PriceTerms { vatInclusive: boolean; vatOnFees: boolean }

export const NO_RATES: LineRates = { vatRate: 0, serviceRate: 0, tourismRate: 0 };

export interface VatLineInput extends LineRates {
  /** Line amount in OMR, as priced (all included, or net when added on top). */
  amount: number;
}

export interface VatResult {
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  serviceCharge: number;
  tourismFee: number;
  totalAmount: number;
  /** Per input line, same order. Each column always sums to its total above. */
  lines: LineTaxes[];
}

const toBaisa = (omr: number) => Math.round(omr * 1000);
const toOMR = (baisa: number) => baisa / 1000;
const toBps = (percent: number) => Math.round(percent * 100);

/** Integer division rounded half up, for non-negative operands. */
const divRound = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));

/** Rates for accommodation in a building. */
export function accommodationRates(
  org: VatOrgSettings,
  property: VatPropertySettings,
  rateType: "daily" | "monthly",
): LineRates {
  const monthly = rateType === "monthly";
  const fees = monthly ? property.feesOnMonthly : property.feesOnDaily;
  return {
    vatRate:     org.vatEnabled && (monthly ? property.vatOnMonthly : property.vatOnDaily) ? org.vatRate : 0,
    serviceRate: org.serviceChargeEnabled && fees ? org.serviceChargeRate : 0,
    tourismRate: org.tourismFeeEnabled && fees ? org.tourismFeeRate : 0,
  };
}

/** Compensation and corrections are not a price for a service, so they carry no fees. */
const NO_FEE_CATEGORIES = ["DAMAGE", "ADJUSTMENT"];

/**
 * Rates for a charge added to a booking. VAT applies whatever the rent treatment;
 * fees follow the booking, so a stay made without them never gets them later.
 */
export function chargeRates(
  org: VatOrgSettings,
  units: { serviceRate: unknown; tourismRate: unknown }[],
  category: string,
): LineRates {
  const fee = (xs: unknown[]) => NO_FEE_CATEGORIES.includes(category) ? 0 : Math.max(0, ...xs.map(Number));
  return {
    vatRate:     org.vatEnabled ? org.vatRate : 0,
    serviceRate: fee(units.map((u) => u.serviceRate)),
    tourismRate: fee(units.map((u) => u.tourismRate)),
  };
}

/** The rates stored on a row, as numbers. */
export function ratesOf(row: { vatRate: unknown; serviceRate: unknown; tourismRate: unknown }): LineRates {
  return { vatRate: Number(row.vatRate), serviceRate: Number(row.serviceRate), tourismRate: Number(row.tourismRate) };
}

/** The three totals under their column names, to store or compare. */
export function taxTotals(r: { taxAmount: unknown; serviceCharge: unknown; tourismFee: unknown }) {
  return { taxAmount: Number(r.taxAmount), serviceCharge: Number(r.serviceCharge), tourismFee: Number(r.tourismFee) };
}

/** Service charge + tourism fee + VAT, in OMR. */
export function sumTaxes(r: { taxAmount: unknown; serviceCharge: unknown; tourismFee: unknown }): number {
  return toOMR(toBaisa(Number(r.taxAmount)) + toBaisa(Number(r.serviceCharge)) + toBaisa(Number(r.tourismFee)));
}

/** Rows to show under a subtotal; `label` is a key of the "vatLabels" texts. */
export function taxRows(r: { taxAmount: unknown; serviceCharge: unknown; tourismFee: unknown; vatInclusive: boolean }) {
  return [
    { label: r.vatInclusive ? "serviceIncluded" : "serviceAdded", amount: Number(r.serviceCharge) },
    { label: r.vatInclusive ? "tourismIncluded" : "tourismAdded", amount: Number(r.tourismFee) },
    { label: r.vatInclusive ? "included" : "added", amount: Number(r.taxAmount) },
  ].filter((x) => x.amount > 0);
}

/**
 * Spread a discount over lines in proportion to their amounts. Leftover baisa go
 * to the largest remainders, so the shares always sum to the discount.
 */
function allocateDiscount(amounts: number[], discount: number): number[] {
  const total = amounts.reduce((s, a) => s + a, 0);
  if (discount <= 0 || total <= 0) return amounts.map(() => 0);
  const shares = amounts.map((a) => Math.floor((discount * a) / total));
  const left = discount - shares.reduce((s, x) => s + x, 0);
  amounts
    .map((a, i) => ({ i, remainder: (discount * a) % total }))
    .sort((x, y) => y.remainder - x.remainder || x.i - y.i)
    .slice(0, left)
    .forEach(({ i }) => { shares[i] += 1; });
  return shares;
}

/** Split a discount (OMR) over amounts in proportion; the parts sum exactly to it. */
export function spreadDiscount(amounts: number[], discount: number): number[] {
  const baisa = amounts.map(toBaisa);
  const total = baisa.reduce((s, a) => s + a, 0);
  return allocateDiscount(baisa, Math.min(Math.max(0, toBaisa(discount)), total)).map(toOMR);
}

type LineAmounts = { lineTotal: unknown; vatAmount: unknown; serviceAmount: unknown; tourismAmount: unknown };

/** Company revenue of a line: excluding VAT, service charge and tourism fee. */
export function lineRevenue(line: LineAmounts, inclusive: boolean): number {
  const total = toBaisa(Number(line.lineTotal));
  const inside = [line.vatAmount, line.serviceAmount, line.tourismAmount].reduce((s: number, x) => s + toBaisa(Number(x)), 0);
  return toOMR(inclusive ? total - inside : total);
}

/**
 * Company revenue of each invoice line after the invoice discount, which is
 * shared over the lines exactly as computeVat shares it. The lines sum to the
 * invoice total excluding VAT and fees.
 */
export function invoiceLineRevenue(invoice: {
  discountAmount: unknown;
  vatInclusive: boolean;
  lineItems: LineAmounts[];
}): number[] {
  const shares = spreadDiscount(invoice.lineItems.map((l) => Number(l.lineTotal)), Number(invoice.discountAmount));
  return invoice.lineItems.map((l, i) =>
    toOMR(toBaisa(lineRevenue(l, invoice.vatInclusive)) - toBaisa(shares[i])));
}

/** VAT and fees on one line, in baisa. `price` is the line amount after discount. */
function splitLine(price: number, v: number, s: number, t: number, terms: PriceTerms) {
  if (!terms.vatInclusive) {
    const service = divRound(price * s, 10_000);
    const tourism = divRound(price * t, 10_000);
    const taxable = price + (terms.vatOnFees ? service + tourism : 0);
    return { vat: divRound(taxable * v, 10_000), service, tourism };
  }
  // Work back from the full price to the parts inside it.
  if (terms.vatOnFees) {
    const vat = divRound(price * v, 10_000 + v);
    const beforeVat = price - vat;
    const parts = 10_000 + s + t;
    return { vat, service: divRound(beforeVat * s, parts), tourism: divRound(beforeVat * t, parts) };
  }
  const parts = 10_000 + s + t + v;
  return { vat: divRound(price * v, parts), service: divRound(price * s, parts), tourism: divRound(price * t, parts) };
}

export function computeVat(
  lines: VatLineInput[],
  discountAmount: number,
  terms: PriceTerms,
): VatResult {
  const amounts = lines.map((l) => toBaisa(l.amount));
  if (amounts.some((a) => !Number.isSafeInteger(a) || a < 0)) {
    throw new RangeError("Line amounts must be non-negative numbers");
  }
  const rates = lines.map((l) => [l.vatRate, l.serviceRate, l.tourismRate].map(toBps));
  if (rates.flat().some((r) => !Number.isSafeInteger(r) || r < 0 || r > 10_000)) {
    throw new RangeError("Rates must be between 0 and 100 percent");
  }

  const subtotal = amounts.reduce((s, a) => s + a, 0);
  const discount = Math.max(0, toBaisa(discountAmount));
  // A discount above the subtotal can't create negative VAT; the total itself
  // keeps the existing behaviour (subtotal − discount).
  const shares = allocateDiscount(amounts, Math.min(discount, subtotal));

  const parts = amounts.map((amount, i) => {
    const [v, s, t] = rates[i];
    return splitLine(amount - shares[i], v, s, t, terms);
  });
  const tax = parts.reduce((s, p) => s + p.vat, 0);
  const service = parts.reduce((s, p) => s + p.service, 0);
  const tourism = parts.reduce((s, p) => s + p.tourism, 0);

  return {
    subtotal: toOMR(subtotal),
    discountAmount: toOMR(discount),
    taxAmount: toOMR(tax),
    serviceCharge: toOMR(service),
    tourismFee: toOMR(tourism),
    totalAmount: toOMR(subtotal - discount + (terms.vatInclusive ? 0 : tax + service + tourism)),
    lines: parts.map((p) => ({ vatAmount: toOMR(p.vat), serviceAmount: toOMR(p.service), tourismAmount: toOMR(p.tourism) })),
  };
}
