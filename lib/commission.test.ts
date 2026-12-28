import test from "node:test";
import assert from "node:assert/strict";
import {
  brokerDues, commissionBasis, computeCommission, netRent, normalizeSource, parseAmount, parsePercent, rentAfterCredit,
  type BrokerSchedule, type CommissionBooking, type CommissionTerms,
} from "./commission";

const booking = (p: Partial<CommissionBooking> = {}): CommissionBooking => ({
  subtotal: 100, discount: 0, tax: 0, vatInclusive: true, grandTotal: 100, returned: 0, ...p,
});
const terms = (p: Partial<CommissionTerms> = {}): CommissionTerms => ({
  channelRate: 0, brokerId: null, brokerType: "PERCENT", brokerValue: 0, ...p,
});

test("no terms means no commission", () => {
  assert.deepEqual(computeCommission(booking(), terms()), { basis: 100, channel: 0, broker: 0 });
});

test("channel percent is charged after the discount", () => {
  const r = computeCommission(booking({ discount: 20, grandTotal: 80 }), terms({ channelRate: 15 }));
  assert.deepEqual(r, { basis: 80, channel: 12, broker: 0 });
});

test("VAT is excluded in both pricing modes", () => {
  assert.equal(commissionBasis(booking({ subtotal: 105, tax: 5, grandTotal: 105 })), 100);
  assert.equal(commissionBasis(booking({ tax: 5, vatInclusive: false, grandTotal: 105 })), 100);
});

test("returned nights reduce the basis, VAT included", () => {
  assert.equal(commissionBasis(booking({ tax: 5, vatInclusive: false, grandTotal: 52.5, returned: 52.5 })), 50);
});

test("a full return leaves nothing, even for a fixed fee", () => {
  const r = computeCommission(booking({ returned: 100, grandTotal: 0 }), terms({ brokerId: "b", brokerType: "FIXED", brokerValue: 10 }));
  assert.deepEqual(r, { basis: 0, channel: 0, broker: 0 });
});

test("early check-out reduction lowers the basis; extra charges don't raise it", () => {
  assert.equal(commissionBasis(booking({ grandTotal: 70 })), 70);
  assert.equal(commissionBasis(booking({ grandTotal: 130 })), 100);
});

test("channel and broker can both apply", () => {
  const r = computeCommission(booking(), terms({ channelRate: 15, brokerId: "b", brokerValue: 5 }));
  assert.deepEqual([r.channel, r.broker], [15, 5]);
});

test("broker value is ignored without a broker", () => {
  assert.equal(computeCommission(booking(), terms({ brokerValue: 10 })).broker, 0);
});

test("fixed fee per booking", () => {
  assert.equal(computeCommission(booking(), terms({ brokerId: "b", brokerType: "FIXED", brokerValue: 7.5 })).broker, 7.5);
});

test("rounds half up to the baisa", () => {
  // 33.335 × 12.5% = 4.166875 → 4.167
  assert.equal(computeCommission(booking({ subtotal: 33.335, grandTotal: 33.335 }), terms({ channelRate: 12.5 })).channel, 4.167);
  // 0.01 × 5% = 0.0005 → 0.001
  assert.equal(computeCommission(booking({ subtotal: 0.01, grandTotal: 0.01 }), terms({ channelRate: 5 })).channel, 0.001);
});

test("large amounts stay exact", () => {
  assert.equal(commissionBasis(booking({ subtotal: 999999.999, tax: 47619.047, grandTotal: 999999.999 })), 952380.952);
});

test("discount above the subtotal gives zero, not a negative", () => {
  assert.equal(commissionBasis(booking({ discount: 150, grandTotal: -50 })), 0);
});

test("input parsing", () => {
  assert.equal(parsePercent("15.5"), 15.5);
  assert.equal(parsePercent(0), 0);
  for (const bad of ["", "-1", "100.01", "abc", "1e2", null, "1.234"]) assert.equal(parsePercent(bad), null, String(bad));
  assert.equal(parseAmount("12.345"), 12.345);
  assert.equal(parseAmount("12.3456"), null);
});

test("source names are normalised", () => {
  assert.equal(normalizeSource(" Booking.com "), "booking_com");
  assert.equal(normalizeSource("Airbnb"), "airbnb");
  assert.equal(normalizeSource("My Partner"), "My Partner");
});

const d = (x: string) => new Date(x);
const plan = (p: Partial<BrokerSchedule>): BrokerSchedule => ({
  status: "CHECKED_IN", plan: "FIRST_MONTH", type: "PERCENT", value: 100, basis: 3000,
  checkIn: d("2027-01-10"), checkOut: d("2027-07-10"), firstMonthRent: 500, invoices: [], ...p,
});

test("first-month plan: one month's rent, once, owed from check-in", () => {
  assert.deepEqual(brokerDues(plan({})), [{ date: d("2027-01-10"), basis: 500, amount: 500 }]);
  assert.equal(brokerDues(plan({ status: "PENDING" }))[0].date, null);
  assert.equal(brokerDues(plan({ value: 50 }))[0].amount, 250);
  assert.equal(brokerDues(plan({ type: "FIXED", value: 200 }))[0].amount, 200);
  // A stay worth less than a month's rent caps the fee.
  assert.equal(brokerDues(plan({ basis: 300 }))[0].amount, 300);
});

test("monthly plan: a percent of each invoice, owed when it is issued", () => {
  const invoices = [
    { draft: false, date: d("2027-01-10"), rent: 500 },
    { draft: true, date: d("2027-01-10"), rent: 500 },
  ];
  const dues = brokerDues(plan({ plan: "MONTHLY", value: 5, invoices }));
  assert.deepEqual(dues.map((x) => [x.date, x.amount]), [[d("2027-01-10"), 25], [null, 25]]);
  assert.equal(brokerDues(plan({ plan: "MONTHLY", value: 5, invoices, status: "COMPLETED" })).length, 1);
  assert.deepEqual(brokerDues(plan({ plan: "MONTHLY", value: 5 })), [{ date: null, basis: 3000, amount: 150 }]);
});

test("check-out plan and cancelled stays", () => {
  assert.equal(brokerDues(plan({ plan: "CHECKOUT", value: 5 }))[0].date, null);
  assert.deepEqual(brokerDues(plan({ plan: "CHECKOUT", value: 5, status: "COMPLETED" })), [{ date: d("2027-07-10"), basis: 3000, amount: 150 }]);
  for (const status of ["CANCELLED", "NO_SHOW"]) assert.deepEqual(brokerDues(plan({ status })), []);
});

test("rent net of VAT, discount and credits", () => {
  const rates = { vatRate: 5, serviceRate: 0, tourismRate: 0, vatOnFees: true };
  assert.equal(netRent({ rent: 588, ...rates, serviceRate: 8, tourismRate: 4, vatInclusive: true, subtotal: 588, discount: 0 }), 500);
  assert.equal(netRent({ rent: 525, ...rates, vatInclusive: true, subtotal: 3150, discount: 0 }), 500);
  assert.equal(netRent({ rent: 500, ...rates, vatInclusive: false, subtotal: 3000, discount: 300 }), 450);
  assert.equal(rentAfterCredit(500, 525, 262.5), 250);
  assert.equal(rentAfterCredit(500, 525, 600), 0);
});
