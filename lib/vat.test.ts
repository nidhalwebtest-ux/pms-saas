import { test } from "node:test";
import assert from "node:assert/strict";
import { accommodationRates, chargeRates, computeVat as compute, invoiceLineRevenue, lineRevenue, NO_RATES, spreadDiscount, sumTaxes, taxRows } from "./vat";

/** Fees off: every result must be what VAT alone gave before fees existed. */
function computeVat(lines: { amount: number; vatRate: number }[], discount: number, vatInclusive: boolean) {
  const [r, other] = [true, false].map((vatOnFees) =>
    compute(lines.map((l) => ({ ...NO_RATES, ...l })), discount, { vatInclusive, vatOnFees }));
  assert.deepEqual(r, other);
  assert.equal(r.serviceCharge + r.tourismFee, 0);
  return { ...r, lineVat: r.lines.map((l) => l.vatAmount) };
}
const noFees = { serviceAmount: 0, tourismAmount: 0 };

const org = {
  vatEnabled: true, vatRate: 5, vatPricesInclude: true,
  serviceChargeEnabled: true, serviceChargeRate: 8, tourismFeeEnabled: true, tourismFeeRate: 4, vatOnFees: true,
};
const building = { vatOnDaily: true, vatOnMonthly: false, feesOnDaily: true, feesOnMonthly: false };
const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 1000) / 1000;

test("inclusive: VAT is extracted and the guest total does not change", () => {
  const r = computeVat([{ amount: 105, vatRate: 5 }], 0, true);
  assert.equal(r.taxAmount, 5);
  assert.equal(r.totalAmount, 105);
});

test("exclusive: VAT is added on top", () => {
  const r = computeVat([{ amount: 100, vatRate: 5 }], 0, false);
  assert.equal(r.taxAmount, 5);
  assert.equal(r.totalAmount, 105);
});

test("zero rate keeps pre-VAT totals in both modes", () => {
  for (const inclusive of [true, false]) {
    const r = computeVat([{ amount: 80.125, vatRate: 0 }, { amount: 20, vatRate: 0 }], 10.5, inclusive);
    assert.equal(r.taxAmount, 0);
    assert.equal(r.totalAmount, 89.625);
  }
});

test("discount is applied before VAT", () => {
  assert.equal(computeVat([{ amount: 100, vatRate: 5 }], 20, false).totalAmount, 84);
  assert.equal(computeVat([{ amount: 125, vatRate: 5 }], 20, true).taxAmount, 5);
});

test("mixed invoice: only the taxable line carries VAT", () => {
  const r = computeVat([{ amount: 300, vatRate: 0 }, { amount: 10, vatRate: 5 }], 0, false);
  assert.deepEqual(r.lineVat, [0, 0.5]);
  assert.equal(r.totalAmount, 310.5);
});

test("rounds half a baisa up", () => {
  assert.equal(computeVat([{ amount: 0.01, vatRate: 5 }], 0, false).taxAmount, 0.001);
  assert.equal(computeVat([{ amount: 0.009, vatRate: 5 }], 0, false).taxAmount, 0);
});

test("line VAT always sums to the invoice VAT, with uneven discounts", () => {
  for (const inclusive of [true, false]) {
    const r = computeVat(
      [33.333, 33.333, 33.334, 7.001].map((amount) => ({ amount, vatRate: 5 })), 10.007, inclusive,
    );
    assert.equal(sum(r.lineVat), r.taxAmount);
  }
});

test("discount above the subtotal never produces negative VAT", () => {
  assert.equal(computeVat([{ amount: 10, vatRate: 5 }], 15, false).taxAmount, 0);
});

test("empty invoice", () => {
  assert.equal(computeVat([], 0, true).totalAmount, 0);
});

test("rejects invalid amounts and rates", () => {
  assert.throws(() => computeVat([{ amount: -1, vatRate: 5 }], 0, true), RangeError);
  assert.throws(() => computeVat([{ amount: NaN, vatRate: 5 }], 0, true), RangeError);
  assert.throws(() => computeVat([{ amount: 1, vatRate: 101 }], 0, true), RangeError);
});

test("rates follow company and building settings", () => {
  assert.deepEqual(accommodationRates(org, building, "daily"), { vatRate: 5, serviceRate: 8, tourismRate: 4 });
  assert.deepEqual(accommodationRates(org, building, "monthly"), NO_RATES);
  assert.deepEqual(accommodationRates({ ...org, vatEnabled: false }, building, "daily"), { vatRate: 0, serviceRate: 8, tourismRate: 4 });
  assert.deepEqual(
    accommodationRates({ ...org, serviceChargeEnabled: false, tourismFeeEnabled: false }, building, "daily"),
    { vatRate: 5, serviceRate: 0, tourismRate: 0 },
  );
});

test("extra charges take VAT from the company and fees from the booking", () => {
  const withFees = [{ serviceRate: "8", tourismRate: "4" }], without = [{ serviceRate: 0, tourismRate: 0 }];
  assert.deepEqual(chargeRates(org, withFees, "CLEANING"), { vatRate: 5, serviceRate: 8, tourismRate: 4 });
  assert.deepEqual(chargeRates(org, without, "CLEANING"), { vatRate: 5, serviceRate: 0, tourismRate: 0 });
  assert.deepEqual(chargeRates(org, withFees, "DAMAGE"), { vatRate: 5, serviceRate: 0, tourismRate: 0 });
  assert.deepEqual(chargeRates(org, [], "OTHER"), { vatRate: 5, serviceRate: 0, tourismRate: 0 });
});

test("whole-stay discount spreads over cycles and sums exactly", () => {
  assert.deepEqual(spreadDiscount([300, 300, 300], 10), [3.334, 3.333, 3.333]);
  assert.equal(sum(spreadDiscount([300, 300, 145.161], 25.5)), 25.5);
  assert.deepEqual(spreadDiscount([300], 0), [0]);
  assert.deepEqual(spreadDiscount([0, 0], 10), [0, 0]);
});

test("net revenue excludes VAT in both modes", () => {
  assert.equal(lineRevenue({ lineTotal: 105, vatAmount: 5, ...noFees }, true), 100);
  assert.equal(lineRevenue({ lineTotal: 100, vatAmount: 5, ...noFees }, false), 100);
});

test("line revenue takes off the discount and sums to the invoice total before VAT", () => {
  for (const inclusive of [true, false]) {
    const v = computeVat([{ amount: 100, vatRate: 5 }, { amount: 33.333, vatRate: 0 }], 10, inclusive);
    const lines = invoiceLineRevenue({
      discountAmount: 10, vatInclusive: inclusive,
      lineItems: [{ lineTotal: 100, vatAmount: v.lineVat[0], ...noFees }, { lineTotal: 33.333, vatAmount: v.lineVat[1], ...noFees }],
    });
    const sum = lines.reduce((s, x) => s + Math.round(x * 1000), 0);
    assert.equal(sum, Math.round((v.totalAmount - v.taxAmount) * 1000));
  }
});

const all = { vatRate: 5, serviceRate: 8, tourismRate: 4 };

test("fees added on top: 8% + 4% of the price, VAT on price and fees", () => {
  const r = compute([{ amount: 100, ...all }], 0, { vatInclusive: false, vatOnFees: true });
  assert.deepEqual([r.serviceCharge, r.tourismFee, r.taxAmount, r.totalAmount], [8, 4, 5.6, 117.6]);
});

test("fees added on top without VAT on them", () => {
  const r = compute([{ amount: 100, ...all }], 0, { vatInclusive: false, vatOnFees: false });
  assert.deepEqual([r.serviceCharge, r.tourismFee, r.taxAmount, r.totalAmount], [8, 4, 5, 117]);
});

test("fees inside the price: the same parts come back out and the total does not change", () => {
  const a = compute([{ amount: 117.6, ...all }], 0, { vatInclusive: true, vatOnFees: true });
  assert.deepEqual([a.serviceCharge, a.tourismFee, a.taxAmount, a.totalAmount], [8, 4, 5.6, 117.6]);
  const b = compute([{ amount: 117, ...all }], 0, { vatInclusive: true, vatOnFees: false });
  assert.deepEqual([b.serviceCharge, b.tourismFee, b.taxAmount, b.totalAmount], [8, 4, 5, 117]);
});

test("fees work with VAT off, and are taken after the discount", () => {
  const r = compute([{ amount: 125, ...all, vatRate: 0 }], 25, { vatInclusive: false, vatOnFees: true });
  assert.deepEqual([r.serviceCharge, r.tourismFee, r.taxAmount, r.totalAmount], [8, 4, 0, 112]);
});

test("in every mode the lines sum to the totals, and revenue + fees + VAT = total", () => {
  for (const vatInclusive of [true, false]) for (const vatOnFees of [true, false]) {
    const lines = [33.333, 47.001, 0.007, 900].map((amount, i) => ({ amount, ...(i === 1 ? NO_RATES : all) }));
    const r = compute(lines, 10.007, { vatInclusive, vatOnFees });
    assert.equal(sum(r.lines.map((l) => l.vatAmount)), r.taxAmount);
    assert.equal(sum(r.lines.map((l) => l.serviceAmount)), r.serviceCharge);
    assert.equal(sum(r.lines.map((l) => l.tourismAmount)), r.tourismFee);
    assert.deepEqual(r.lines[1], { vatAmount: 0, serviceAmount: 0, tourismAmount: 0 });
    const revenue = invoiceLineRevenue({
      discountAmount: 10.007, vatInclusive, lineItems: r.lines.map((l, i) => ({ ...l, lineTotal: lines[i].amount })),
    });
    assert.equal(sum([...revenue, sumTaxes(r)]), r.totalAmount);
  }
});

test("rows to show skip what is not charged", () => {
  assert.deepEqual(taxRows({ taxAmount: 0, serviceCharge: "8.000", tourismFee: 4, vatInclusive: false }),
    [{ label: "serviceAdded", amount: 8 }, { label: "tourismAdded", amount: 4 }]);
});
