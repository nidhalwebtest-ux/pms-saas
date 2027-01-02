import { test } from "node:test";
import assert from "node:assert/strict";
import { amountToWordsAr, amountToWordsEn } from "./amount-words";
import { formatAmount } from "./html";
import { parseLineItem } from "./line-item";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

test("amounts in English words", () => {
  assert.equal(amountToWordsEn(300), "Three Hundred Omani Rials Only");
  assert.equal(amountToWordsEn(1), "One Omani Rial Only");
  assert.equal(amountToWordsEn(0), "Zero Omani Rials Only");
  assert.equal(amountToWordsEn(0.5), "Five Hundred Baisa Only");
  assert.equal(amountToWordsEn(257.992), "Two Hundred Fifty-Seven Omani Rials and Nine Hundred Ninety-Two Baisa Only");
  assert.equal(amountToWordsEn(1_012_000.001), "One Million Twelve Thousand Omani Rials and One Baisa Only");
});

test("amounts in Arabic words agree with the number", () => {
  assert.equal(amountToWordsAr(1), "فقط ريال عماني واحد لا غير");
  assert.equal(amountToWordsAr(2), "فقط ريالان عمانيان لا غير");
  assert.equal(amountToWordsAr(5), "فقط خمسة ريالات عمانية لا غير");
  assert.equal(amountToWordsAr(11), "فقط أحد عشر ريالاً عمانياً لا غير");
  assert.equal(amountToWordsAr(300), "فقط ثلاثمئة ريال عماني لا غير");
  assert.equal(amountToWordsAr(102), "فقط مئة وريالان عمانيان لا غير");
  assert.equal(amountToWordsAr(12_000), "فقط اثنا عشر ألف ريال عماني لا غير");
  assert.equal(amountToWordsAr(3_450.003), "فقط ثلاثة آلاف وأربعمئة وخمسون ريالاً عمانياً وثلاث بيسات لا غير");
  assert.equal(amountToWordsAr(2_000), "فقط ألفا ريال عماني لا غير");
  assert.equal(amountToWordsAr(200), "فقط مئتا ريال عماني لا غير");
  assert.equal(amountToWordsAr(11_250), "فقط أحد عشر ألفاً ومئتان وخمسون ريالاً عمانياً لا غير");
  assert.equal(amountToWordsAr(0), "فقط صفر ريال عماني لا غير");
});

test("amount formatting", () => {
  assert.equal(formatAmount(2457.992), "2,457.992");
  assert.equal(formatAmount(-1234567.5), "−1,234,567.500");
  assert.equal(formatAmount(-0.0001), "0.000");
});

test("stored invoice line descriptions are split", () => {
  assert.deepEqual(parseLineItem("A-204 — Default rate (2026-06-27 – 2026-06-30)", "A-204"),
    { unit: "A-204", text: null, rateName: null, from: "2026-06-27", to: "2026-06-30" });
  assert.deepEqual(parseLineItem("A-204 — Khareef 2026 rate (2026-07-01 – 2026-07-05)", "A-204"),
    { unit: "A-204", text: null, rateName: "Khareef 2026", from: "2026-07-01", to: "2026-07-05" });
  assert.deepEqual(parseLineItem("Airport pick-up", null), { unit: null, text: "Airport pick-up" });
  assert.deepEqual(parseLineItem("Extra bed", "B-101"), { unit: "B-101", text: "Extra bed" });
});

// The PDF server has no system fonts: a symbol missing from the embedded Inter
// (Latin) and Cairo (Arabic) subsets prints as an empty box.
test("PDF texts only use characters the embedded fonts have", () => {
  const bad: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") { if (/[\u2190-\u21ff\u2300-\u27bf\u{1f000}-\u{1faff}]/u.test(v)) bad.push(`${path}: ${v}`); }
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  for (const [l, m] of [["en", en], ["ar", ar]] as const) walk(m.pdfs, `${l}.pdfs`);
  assert.deepEqual(bad, []);
});
