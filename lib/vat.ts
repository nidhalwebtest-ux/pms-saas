/**
 * VAT engine: the single place VAT is calculated.
 *
 * Money is computed in integer baisa (1 OMR = 1000 baisa) and rates in basis
 * points (5% = 500), so no floating-point arithmetic touches an amount.
 *
 * VAT is per LINE, because one invoice can mix treatments (exempt monthly rent
 * plus a taxable service, or units in differently-configured buildings).
 *
 *   inclusive: line amounts already contain VAT → total = subtotal − discount
 *   exclusive: VAT is added on top              → total = subtotal − discount + VAT
 *
 * A rate of 0 means exempt / VAT off and leaves totals exactly as they were
 * before VAT existed.
 */

export interface VatOrgSettings {
  vatEnabled: boolean;
  /** Percent, e.g. 5 for 5%. */
  vatRate: number;
  vatPricesInclude: boolean;
}

export interface VatPropertySettings {
  vatOnDaily: boolean;
  vatOnMonthly: boolean;
}

export interface VatLineInput {
  /** Line amount in OMR, as priced (gross when inclusive, net when exclusive). */
  amount: number;
  /** Percent, e.g. 5 for 5%. */
  vatRate: number;
}

export interface VatResult {
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  /** VAT per input line, same order. Always sums to taxAmount. */
  lineVat: number[];
}

const toBaisa = (omr: number) => Math.round(omr * 1000);
const toOMR = (baisa: number) => baisa / 1000;
const toBps = (percent: number) => Math.round(percent * 100);

/** Integer division rounded half up, for non-negative operands. */
const divRound = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));

/** VAT rate (percent) for accommodation in a building. */
export function accommodationVatRate(
  org: VatOrgSettings,
  property: VatPropertySettings,
  rateType: "daily" | "monthly",
): number {
  if (!org.vatEnabled) return 0;
  const taxable = rateType === "monthly" ? property.vatOnMonthly : property.vatOnDaily;
  return taxable ? org.vatRate : 0;
}

/** VAT rate (percent) for extra services, taxable whatever the rent treatment. */
export function serviceVatRate(org: VatOrgSettings): number {
  return org.vatEnabled ? org.vatRate : 0;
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

/** Revenue of a line excluding VAT. */
export function lineNetOfVat(
  line: { lineTotal: unknown; vatAmount: unknown },
  inclusive: boolean,
): number {
  const total = toBaisa(Number(line.lineTotal));
  return toOMR(inclusive ? total - toBaisa(Number(line.vatAmount)) : total);
}

/**
 * Revenue of each invoice line excluding VAT and after the invoice discount,
 * which is shared over the lines exactly as computeVat shares it. The lines sum
 * to the invoice total excluding VAT.
 */
export function invoiceLineRevenue(invoice: {
  discountAmount: unknown;
  vatInclusive: boolean;
  lineItems: { lineTotal: unknown; vatAmount: unknown }[];
}): number[] {
  const shares = spreadDiscount(invoice.lineItems.map((l) => Number(l.lineTotal)), Number(invoice.discountAmount));
  return invoice.lineItems.map((l, i) =>
    toOMR(toBaisa(lineNetOfVat(l, invoice.vatInclusive)) - toBaisa(shares[i])));
}

export function computeVat(
  lines: VatLineInput[],
  discountAmount: number,
  inclusive: boolean,
): VatResult {
  const amounts = lines.map((l) => toBaisa(l.amount));
  if (amounts.some((a) => !Number.isSafeInteger(a) || a < 0)) {
    throw new RangeError("VAT line amounts must be non-negative numbers");
  }
  const rates = lines.map((l) => toBps(l.vatRate));
  if (rates.some((r) => !Number.isSafeInteger(r) || r < 0 || r > 10_000)) {
    throw new RangeError("VAT rate must be between 0 and 100 percent");
  }

  const subtotal = amounts.reduce((s, a) => s + a, 0);
  const discount = Math.max(0, toBaisa(discountAmount));
  // A discount above the subtotal can't create negative VAT; the total itself
  // keeps the existing behaviour (subtotal − discount).
  const shares = allocateDiscount(amounts, Math.min(discount, subtotal));

  const vat = amounts.map((amount, i) => {
    const base = amount - shares[i];
    return inclusive
      ? divRound(base * rates[i], 10_000 + rates[i])
      : divRound(base * rates[i], 10_000);
  });
  const tax = vat.reduce((s, v) => s + v, 0);

  return {
    subtotal: toOMR(subtotal),
    discountAmount: toOMR(discount),
    taxAmount: toOMR(tax),
    totalAmount: toOMR(subtotal - discount + (inclusive ? 0 : tax)),
    lineVat: vat.map(toOMR),
  };
}
