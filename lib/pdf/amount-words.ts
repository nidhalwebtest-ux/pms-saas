/**
 * Omani Rial amounts in words, for receipts, invoices and vouchers.
 * Works in integer baisa, up to 999,999,999.999.
 */

const ONES_EN = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS_EN = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below1000En(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(`${ONES_EN[Math.floor(n / 100)]} Hundred`);
  const r = n % 100;
  if (r >= 20) parts.push(TENS_EN[Math.floor(r / 10)] + (r % 10 ? `-${ONES_EN[r % 10]}` : ""));
  else if (r > 0) parts.push(ONES_EN[r]);
  return parts.join(" ");
}

function integerEn(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  if (millions) parts.push(`${below1000En(millions)} Million`);
  if (thousands) parts.push(`${below1000En(thousands)} Thousand`);
  if (n % 1000) parts.push(below1000En(n % 1000));
  return parts.join(" ");
}

// Arabic: numbers 1-19 agree with the counted noun's gender.
const ONES_AR_M = [
  "", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة", "أحد عشر", "اثنا عشر",
  "ثلاثة عشر", "أربعة عشر", "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر",
];
const ONES_AR_F = [
  "", "واحدة", "اثنتان", "ثلاث", "أربع", "خمس", "ست", "سبع", "ثماني", "تسع", "عشر", "إحدى عشرة", "اثنتا عشرة",
  "ثلاث عشرة", "أربع عشرة", "خمس عشرة", "ست عشرة", "سبع عشرة", "ثماني عشرة", "تسع عشرة",
];
const TENS_AR = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const HUNDREDS_AR = ["", "مئة", "مئتان", "ثلاثمئة", "أربعمئة", "خمسمئة", "ستمئة", "سبعمئة", "ثمانمئة", "تسعمئة"];

function below1000Ar(n: number, ones = ONES_AR_M): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(HUNDREDS_AR[Math.floor(n / 100)]);
  const r = n % 100;
  if (r >= 20) {
    if (r % 10) parts.push(ones[r % 10]);
    parts.push(TENS_AR[Math.floor(r / 10)]);
  } else if (r > 0) parts.push(ones[r]);
  return parts.join(" و");
}

interface NounAr { one: string; two: string; few: string; many: string; hundred: string; ones: string[] }

/** "ثلاثة ريالات", "أحد عشر ريالاً", "مئة ريال": the noun changes with the number. */
function countedAr(n: number, noun: NounAr): string {
  if (n === 1) return noun.one;
  if (n === 2) return noun.two;
  const parts: string[] = [];
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  if (millions) parts.push(countedAr(millions, thousands || rest ? MILLION : MILLION_OF));
  if (thousands) parts.push(countedAr(thousands, rest ? THOUSAND : THOUSAND_OF));
  // "مئة وريالان": a trailing 1 or 2 is carried by the noun itself.
  const last = rest % 100;
  if (last === 1 || last === 2) {
    if (rest > 2) parts.push(below1000Ar(rest - last, noun.ones));
    parts.push(last === 1 ? noun.one : noun.two);
    return parts.join(" و");
  }
  if (rest) parts.push(below1000Ar(rest, noun.ones));
  const form = last >= 3 && last <= 10 ? noun.few : last >= 11 ? noun.many : noun.hundred;
  // "مئتان" loses its ending directly before the noun: "مئتا ريال".
  return `${parts.join(" و").replace(/مئتان$/, "مئتا")} ${form}`;
}

const THOUSAND: NounAr = { one: "ألف", two: "ألفان", few: "آلاف", many: "ألفاً", hundred: "ألف", ones: ONES_AR_M };
const MILLION: NounAr = { one: "مليون", two: "مليونان", few: "ملايين", many: "مليوناً", hundred: "مليون", ones: ONES_AR_M };
// Directly before the counted noun: "ألفا ريال", "اثنا عشر ألف ريال".
const THOUSAND_OF: NounAr = { ...THOUSAND, two: "ألفا", many: "ألف" };
const MILLION_OF: NounAr = { ...MILLION, two: "مليونا", many: "مليون" };
const RIAL: NounAr = {
  one: "ريال عماني واحد", two: "ريالان عمانيان", few: "ريالات عمانية", many: "ريالاً عمانياً", hundred: "ريال عماني", ones: ONES_AR_M,
};
const BAISA: NounAr = { one: "بيسة واحدة", two: "بيستان", few: "بيسات", many: "بيسة", hundred: "بيسة", ones: ONES_AR_F };

function split(amount: number): [rials: number, baisa: number] {
  const total = Math.round(Math.abs(amount) * 1000);
  return [Math.floor(total / 1000), total % 1000];
}

export function amountToWordsEn(amount: number): string {
  const [rials, baisa] = split(amount);
  const parts: string[] = [];
  if (rials || !baisa) parts.push(`${integerEn(rials)} Omani Rial${rials === 1 ? "" : "s"}`);
  if (baisa) parts.push(`${integerEn(baisa)} Baisa`);
  return `${parts.join(" and ")} Only`;
}

export function amountToWordsAr(amount: number): string {
  const [rials, baisa] = split(amount);
  const parts: string[] = [];
  if (rials) parts.push(countedAr(rials, RIAL));
  else if (!baisa) parts.push("صفر ريال عماني");
  if (baisa) parts.push(countedAr(baisa, BAISA));
  return `فقط ${parts.join(" و")} لا غير`;
}
