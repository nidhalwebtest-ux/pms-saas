import { test } from "node:test";
import assert from "node:assert/strict";
import { accommodationVatRate, computeVat, invoiceLineRevenue, lineNetOfVat, serviceVatRate, spreadDiscount } from "./vat";

const org = { vatEnabled: true, vatRate: 5, vatPricesInclude: true };
const building = { vatOnDaily: true, vatOnMonthly: false };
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

test("rate follows company and building settings", () => {
  assert.equal(accommodationVatRate(org, building, "daily"), 5);
  assert.equal(accommodationVatRate(org, building, "monthly"), 0);
  assert.equal(accommodationVatRate({ ...org, vatEnabled: false }, building, "daily"), 0);
  assert.equal(serviceVatRate(org), 5);
  assert.equal(serviceVatRate({ ...org, vatEnabled: false }), 0);
});

test("whole-stay discount spreads over cycles and sums exactly", () => {
  assert.deepEqual(spreadDiscount([300, 300, 300], 10), [3.334, 3.333, 3.333]);
  assert.equal(sum(spreadDiscount([300, 300, 145.161], 25.5)), 25.5);
  assert.deepEqual(spreadDiscount([300], 0), [0]);
  assert.deepEqual(spreadDiscount([0, 0], 10), [0, 0]);
});

test("net revenue excludes VAT in both modes", () => {
  assert.equal(lineNetOfVat({ lineTotal: 105, vatAmount: 5 }, true), 100);
  assert.equal(lineNetOfVat({ lineTotal: 100, vatAmount: 5 }, false), 100);
});

test("line revenue takes off the discount and sums to the invoice total before VAT", () => {
  for (const inclusive of [true, false]) {
    const v = computeVat([{ amount: 100, vatRate: 5 }, { amount: 33.333, vatRate: 0 }], 10, inclusive);
    const lines = invoiceLineRevenue({
      discountAmount: 10, vatInclusive: inclusive,
      lineItems: [{ lineTotal: 100, vatAmount: v.lineVat[0] }, { lineTotal: 33.333, vatAmount: v.lineVat[1] }],
    });
    const sum = lines.reduce((s, x) => s + Math.round(x * 1000), 0);
    assert.equal(sum, Math.round((v.totalAmount - v.taxAmount) * 1000));
  }
});
