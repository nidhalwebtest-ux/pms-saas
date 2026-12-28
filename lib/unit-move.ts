/**
 * Pricing of a unit move (pure, no DB): what the rest of the stay was priced at
 * on the old unit, and what it costs on the new one.
 *
 * Daily stays are priced from the segments saved on the booking, so the guest is
 * compared against what they were charged, not today's price list. Monthly stays
 * follow the invoice cycles: a part month is rate × days / 30.
 */

/** Saved price segment (ReservationUnit.pricingSegments). */
export interface MoveSegment {
  startDate: string; // YYYY-MM-DD
  endDate: string;   // last night
  nights: number;
  rateAmount: number;
  rateSource: string;
  seasonalPriceName: string | null;
  subtotal: number;
}

const DAY = 86_400_000;
const baisa = (omr: number) => Math.round(omr * 1000);
const omr = (b: number) => b / 1000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);

export const sumSegments = (segs: { subtotal: number }[]) => omr(segs.reduce((s, x) => s + baisa(x.subtotal), 0));

/** Equal nights as one segment; the subtotal is exact even when the rate is rounded. */
function flat(startMs: number, nights: number, subtotal: number, rateSource: string): MoveSegment {
  return {
    startDate: iso(startMs), endDate: iso(startMs + (nights - 1) * DAY), nights,
    rateAmount: omr(Math.round(baisa(subtotal) / nights)), rateSource, seasonalPriceName: null, subtotal,
  };
}

/** One rate for every night of [from, from + nights). */
export function flatSegments(from: string, nights: number, rate: number, rateSource: string): MoveSegment[] {
  return nights > 0 ? [flat(ms(from), nights, omr(baisa(rate) * nights), rateSource)] : [];
}

/**
 * Split a daily booking unit at the move date. The two parts always add up to
 * the unit's subtotal. Nights added by an extension have no saved segment, so
 * they share what the segments leave over.
 */
export function splitDailyAtMove(
  unit: { from: string; to: string; subtotal: number; segments: Partial<MoveSegment>[] | null },
  moveDate: string,
): { before: MoveSegment[]; after: MoveSegment[] } {
  const start = ms(unit.from), end = ms(unit.to), move = ms(moveDate);
  const known = (unit.segments ?? []).filter((s): s is MoveSegment => !!s.startDate && !!s.nights && s.subtotal != null);
  const knownNights = known.reduce((s, x) => s + x.nights, 0);
  const nights = Math.round((end - start) / DAY);
  const usable = knownNights > 0 && knownNights <= nights && baisa(sumSegments(known)) <= baisa(unit.subtotal);

  const all: MoveSegment[] = usable ? known.map((s) => ({ ...s, startDate: s.startDate.slice(0, 10) })) : [];
  const restNights = nights - (usable ? knownNights : 0);
  const rest = baisa(unit.subtotal) - baisa(sumSegments(all));
  if (restNights > 0) all.push(flat(end - restNights * DAY, restNights, omr(rest), "manual_override"));
  else if (rest > 0 && all.length) all[all.length - 1].subtotal = omr(baisa(all[all.length - 1].subtotal) + rest);

  const before: MoveSegment[] = [], after: MoveSegment[] = [];
  for (const seg of all) {
    const s = ms(seg.startDate);
    const kept = Math.min(seg.nights, Math.max(0, Math.round((move - s) / DAY)));
    if (kept === seg.nights) { before.push(seg); continue; }
    if (kept === 0) { after.push(seg); continue; }
    const head = Math.round((baisa(seg.subtotal) * kept) / seg.nights);
    before.push({ ...seg, nights: kept, endDate: iso(s + (kept - 1) * DAY), subtotal: omr(head) });
    after.push({ ...seg, nights: seg.nights - kept, startDate: iso(move), subtotal: omr(baisa(seg.subtotal) - head) });
  }
  return { before, after };
}

/** A billing cycle; dates are UTC midnights and periodEnd is inclusive. */
export interface MoveCycle { periodStart: Date; periodEnd: Date; days: number; isFullMonth: boolean }

/** Rent of a cycle from `from` (a UTC midnight) to the cycle's end. */
export function cycleRentFrom(rate: number, c: MoveCycle, from?: Date | null): number {
  const r = Math.max(0, baisa(rate));
  const whole = c.isFullMonth ? r : Math.round((r * c.days) / 30);
  if (!from || from <= c.periodStart) return omr(whole);
  if (from > c.periodEnd) return 0;
  const days = Math.round((c.periodEnd.getTime() - from.getTime()) / DAY) + 1;
  return omr(Math.min(whole, Math.round((r * days) / 30)));
}
