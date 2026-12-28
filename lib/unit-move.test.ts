import test from "node:test";
import assert from "node:assert/strict";
import { cycleRentFrom, flatSegments, splitDailyAtMove, sumSegments, type MoveCycle, type MoveSegment } from "./unit-move";

const seg = (startDate: string, endDate: string, nights: number, rate: number): MoveSegment => ({
  startDate, endDate, nights, rateAmount: rate, rateSource: "default_price", seasonalPriceName: null, subtotal: nights * rate,
});
const cycle = (from: string, to: string, isFullMonth = true): MoveCycle => {
  const periodStart = new Date(from), periodEnd = new Date(to);
  return { periodStart, periodEnd, isFullMonth, days: Math.round((+periodEnd - +periodStart) / 86400000) + 1 };
};

test("a daily stay is split at the move date across price segments", () => {
  const { before, after } = splitDailyAtMove({
    from: "2027-06-28", to: "2027-07-04", subtotal: 3 * 20 + 3 * 40,
    segments: [seg("2027-06-28", "2027-06-30", 3, 20), seg("2027-07-01", "2027-07-03", 3, 40)],
  }, "2027-07-02");
  assert.deepEqual([sumSegments(before), sumSegments(after)], [100, 80]);
  assert.deepEqual(after.map((s) => [s.startDate, s.endDate, s.nights]), [["2027-07-02", "2027-07-03", 2]]);
});

test("nights added by an extension keep the price they were extended at", () => {
  const { before, after } = splitDailyAtMove({
    from: "2027-01-01", to: "2027-01-07", subtotal: 4 * 20 + 2 * 35, segments: [seg("2027-01-01", "2027-01-04", 4, 20)],
  }, "2027-01-04");
  assert.deepEqual([sumSegments(before), sumSegments(after)], [60, 90]);
});

test("no saved segments: the subtotal is shared by nights, to the baisa", () => {
  const { before, after } = splitDailyAtMove({ from: "2027-01-01", to: "2027-01-04", subtotal: 100, segments: null }, "2027-01-02");
  assert.deepEqual([sumSegments(before), sumSegments(after)], [33.333, 66.667]);
});

test("moving on the first day leaves nothing on the old unit", () => {
  const { before, after } = splitDailyAtMove({ from: "2027-01-01", to: "2027-01-03", subtotal: 50, segments: [seg("2027-01-01", "2027-01-02", 2, 25)] }, "2027-01-01");
  assert.deepEqual([before.length, sumSegments(after)], [0, 50]);
});

test("flat segments", () => {
  assert.deepEqual(flatSegments("2027-01-30", 3, 12.345, "manual_override").map((s) => [s.endDate, s.subtotal]), [["2027-02-01", 37.035]]);
  assert.deepEqual(flatSegments("2027-01-30", 0, 12, "x"), []);
});

test("monthly rent from a date to the end of the cycle", () => {
  const c = cycle("2027-01-10", "2027-02-09");
  assert.equal(cycleRentFrom(300, c), 300);
  assert.equal(cycleRentFrom(300, c, new Date("2027-01-10")), 300);
  assert.equal(cycleRentFrom(300, c, new Date("2027-01-31")), 100); // 10 days
  assert.equal(cycleRentFrom(300, c, new Date("2027-01-11")), 300); // 30 of 31 days never exceeds the month
  assert.equal(cycleRentFrom(300, c, new Date("2027-02-10")), 0);
  assert.equal(cycleRentFrom(300, cycle("2027-02-10", "2027-02-24", false)), 150);
});
