import { createTranslator } from "next-intl";
import { getLocale } from "next-intl/server";
import { dirFor, isLocale, defaultLocale, type Locale } from "@/i18n/config";
import type { DisplayStatus } from "@/lib/reservation-status";

/**
 * Every PDF is bilingual: labels appear in the reader's language first, then in
 * the other one. Values (names, dates, statuses) use the reader's language.
 */

/** A label in both languages: `a` is the reader's language, `b` the other. */
export interface Bi { a: string; b: string }

type Params = Record<string, string | number>;

export interface PdfI18n {
  locale: Locale;
  otherLocale: Locale;
  dir: "ltr" | "rtl";
  /** Text in the reader's language. `key` is a full path, e.g. "pdfs.receipt.title". */
  t: (key: string, params?: Params) => string;
  has: (key: string) => boolean;
  /** The same text in both languages; `otherParams` if the values differ by language. */
  bi: (key: string, params?: Params, otherParams?: Params) => Bi;
  /** A label with the currency after it: "Amount (OMR)". */
  biCur: (key: string) => Bi;
  /** Text for a stored code ("CASH"), or a readable form of the code if it has no text. */
  code: (prefix: string, code: string | null | undefined) => string;
  /** 27 June 2026 */
  date: (d: Date | string | null) => string;
  /** 27 Jun 2026 */
  dateShort: (d: Date | string | null) => string;
  /** Sat, 27 Jun 2026 */
  dateDay: (d: Date | string | null) => string;
  /** 27 Jun 2026, 14:30 */
  dateTime: (d: Date | string | null) => string;
  /** A calendar day that has no time of day (report filters); never shifted by time zone. */
  dayOnly: (d: Date | string) => string;
}

// Servers run in UTC; documents must show the day and hour staff see on screen.
const TIME_ZONE = "Asia/Muscat";

// next-intl's getTranslations({ locale }) always reads the messages of the
// request's own language here (see i18n/request.ts), so load both files directly.
const load = async (locale: Locale) => (await import(`../messages/${locale}.json`)).default;

export async function getPdfI18n(): Promise<PdfI18n> {
  const requested = await getLocale();
  const locale: Locale = isLocale(requested) ? requested : defaultLocale;
  const otherLocale: Locale = locale === "ar" ? "en" : "ar";
  const [messages, otherMessages] = await Promise.all([load(locale), load(otherLocale)]);

  const make = (l: Locale, m: unknown) => {
    const tr = createTranslator({ locale: l, messages: m as Record<string, never>, timeZone: TIME_ZONE });
    return tr as unknown as ((key: string, params?: Params) => string) & { has: (key: string) => boolean };
  };
  const first = make(locale, messages);
  const second = make(otherLocale, otherMessages);

  const label = (s: string) => s.replace(/\s*:\s*$/, "");
  const bi = (key: string, params?: Params, otherParams = params): Bi => ({ a: label(first(key, params)), b: label(second(key, otherParams)) });

  const fmt = (opts: Intl.DateTimeFormatOptions, timeZone = TIME_ZONE) => {
    const f = new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn-ca-gregory" : "en-GB", { ...opts, timeZone });
    return (d: Date | string | null) => (d ? f.format(new Date(d)) : "—");
  };
  const short: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };

  return {
    locale,
    otherLocale,
    dir: dirFor(locale),
    t: first,
    has: first.has,
    bi,
    biCur: (key) => {
      const l = bi(key);
      return { a: `${l.a} (${first("pdfs.common.omr")})`, b: `${l.b} (${second("pdfs.common.omr")})` };
    },
    code: (prefix, code) => {
      if (!code) return "—";
      if (first.has(`${prefix}.${code}`)) return first(`${prefix}.${code}`);
      const text = code.replace(/_/g, " ").toLowerCase();
      return text.charAt(0).toUpperCase() + text.slice(1);
    },
    date: fmt({ day: "numeric", month: "long", year: "numeric" }),
    dateShort: fmt(short),
    dateDay: fmt({ ...short, weekday: "short" }),
    dateTime: fmt({ ...short, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    dayOnly: fmt(short, "UTC"),
  };
}

export const DISPLAY_STATUS_KEY: Record<DisplayStatus, string> = {
  Upcoming: "upcoming",
  "Arriving Today": "arrivingToday",
  "Overdue Arrival": "overdueArrival",
  "In House": "inHouse",
  "Due Checkout": "dueCheckout",
  Overstay: "overstay",
  "Checked Out": "checkedOut",
  Cancelled: "cancelled",
  "No Show": "noShow",
  Pending: "upcoming",
};
