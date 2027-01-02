import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findDuplicatePairs, findMatchesFor, normalizeIdNumber, normalizeName, normalizePhone, pairKey,
  MAX_SHARED, type DuplicateCandidate,
} from "./tenant-duplicates";

const t = (id: string, o: Partial<DuplicateCandidate> = {}): DuplicateCandidate =>
  ({ id, firstName: `First${id}`, lastName: `Last${id}`, ...o });

test("phones match across formats", () => {
  for (const p of ["+968 9123 4567", "0096891234567", "91234567", "٩١٢٣٤٥٦٧"]) assert.equal(normalizePhone(p), "91234567");
  assert.equal(normalizePhone("+971 50 123 4567"), "971501234567");
  assert.equal(normalizePhone("00000000"), null);
  assert.equal(normalizePhone("123"), null);
});

test("ID numbers ignore spaces, dashes and case", () => {
  assert.equal(normalizeIdNumber(" ab-123 456 "), "AB123456");
  assert.equal(normalizeIdNumber("١٢٣٤"), "1234");
  assert.equal(normalizeIdNumber("0000"), null);
});

test("names tolerate spelling, order and particles", () => {
  assert.equal(normalizeName("Mohammed Al-Balushi"), normalizeName("Muhammad Balushi"));
  assert.equal(normalizeName("Ahmed bin Salem"), normalizeName("salim AHMAD"));
  assert.equal(normalizeName("أحمد البلوشي"), normalizeName("احمد بلوشي"));
  assert.notEqual(normalizeName("Said Hamed"), normalizeName("Saad Hamed"));
  assert.notEqual(normalizeName("Salma Hamed"), normalizeName("Salem Hamed"));
  assert.equal(normalizeName("Ahmed —"), null);
});

test("pairs carry every reason, strongest first", () => {
  const pairs = findDuplicatePairs([
    t("1", { firstName: "Ali", lastName: "Hassan", idNumber: "111" + "2", phone: "91111112" }),
    t("2", { firstName: "Ali", lastName: "Hassan", idNumber: "9998", phone: "92222223" }),
    t("3", { idNumber: "111-2", whatsappNumber: "+96891111112" }),
  ]);
  assert.deepEqual(pairs.map((p) => [pairKey(p.aId, p.bId), p.reasons, p.level, p.warn]), [
    ["1|3", ["id", "phone"], "high", true],
    ["1|2", ["name"], "low", false], // same name, different IDs: listed, but no warning
  ]);
});

test("same name warns when an ID is missing", () => {
  const [p] = findDuplicatePairs([t("1", { firstName: "Ali", lastName: "Hassan", idNumber: "1112" }), t("2", { firstName: "Ali", lastName: "Hassan" })]);
  assert.equal(p.warn, true);
});

test("dismissed pairs and filler values are left out", () => {
  const two = [t("1", { phone: "91111112" }), t("2", { phone: "91111112" })];
  assert.equal(findDuplicatePairs(two).length, 1);
  assert.equal(findDuplicatePairs(two, new Set([pairKey("2", "1")])).length, 0);
  const many = Array.from({ length: MAX_SHARED + 1 }, (_, i) => t(String(i), { phone: "91234567" }));
  assert.equal(findDuplicatePairs(many).length, 0);
});

test("companies match by company name, not by contact person", () => {
  const co = (id: string, corporateName: string) => t(id, { tenantType: "corporate", corporateName, firstName: "Ali", lastName: "Hassan" });
  assert.equal(findDuplicatePairs([co("1", "Oman Oil"), co("2", "Salalah Port")]).length, 0);
  assert.equal(findDuplicatePairs([co("1", "Oman Oil"), co("2", "oman  oil")]).length, 1);
});

test("findMatchesFor only returns the target's own matches", () => {
  const all = [t("1", { phone: "91111112" }), t("2", { phone: "91111112" }), t("3", { email: "a@b.c" }), t("4", { email: "A@b.c" })];
  assert.deepEqual(findMatchesFor(all[0], all).map((m) => m.id), ["2"]);
  assert.deepEqual(findMatchesFor(t("new", { email: "a@B.c" }), all).map((m) => m.id), ["3", "4"]);
});
