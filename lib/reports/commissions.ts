import { loadPayableCommissions } from "@/lib/commission-server";

/**
 * Commissions: what each booking channel and broker cost, counted in
 * the period it became owed. A booking with both appears in both lists; the
 * totals count its basis once. Amounts exclude VAT.
 */

const DAY = 86_400_000;
const toDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface CommissionRow { key: string; name: string | null; nameAr: string | null; bookings: number; basis: number; commission: number; net: number }
export interface CommissionReport {
  kpis: { basis: number; channel: number; broker: number; total: number; net: number; bookings: number };
  channels: CommissionRow[];
  brokers: CommissionRow[];
}

export async function getCommissions(params: { orgId: string; from: Date; to: Date; propertyId?: string }): Promise<CommissionReport> {
  const entries = await loadPayableCommissions({
    orgId: params.orgId, propertyId: params.propertyId,
    from: new Date(toDay(params.from)), toExclusive: new Date(toDay(params.to) + DAY),
  });

  const channels = new Map<string, CommissionRow>();
  const brokers = new Map<string, CommissionRow>();
  const seen = new Set<string>();
  const add = (map: Map<string, CommissionRow>, key: string, id: string, name: string | null, nameAr: string | null, basis: number, commission: number) => {
    const row = map.get(key) ?? { key, name, nameAr, bookings: 0, basis: 0, commission: 0, net: 0 };
    if (!seen.has(`${key}:${id}`)) { seen.add(`${key}:${id}`); row.bookings++; }
    row.basis = r3(row.basis + basis);
    row.commission = r3(row.commission + commission);
    row.net = r3(row.basis - row.commission);
    map.set(key, row);
  };

  const k = { basis: 0, channel: 0, broker: 0, total: 0, net: 0, bookings: new Set(entries.map((b) => b.id)).size };
  const perBooking = new Map<string, { channel: number; broker: number }>();
  for (const b of entries) {
    const sum = (f: "channelBasis" | "brokerBasis" | "channel" | "broker") => r3(b.shares.reduce((s, x) => s + x[f], 0));
    const [channel, broker] = [sum("channel"), sum("broker")];
    const p = perBooking.get(b.id) ?? { channel: 0, broker: 0 };
    p.channel = r3(p.channel + sum("channelBasis"));
    p.broker = r3(p.broker + sum("brokerBasis"));
    perBooking.set(b.id, p);
    k.channel = r3(k.channel + channel);
    k.broker = r3(k.broker + broker);
    if (channel > 0) add(channels, b.source, b.id, null, null, sum("channelBasis"), channel);
    if (b.brokerId && (broker > 0 || sum("brokerBasis") > 0)) add(brokers, b.brokerId, b.id, b.brokerName, b.brokerNameAr, sum("brokerBasis"), broker);
  }
  // A booking with both a channel and a broker counts its amount once.
  for (const p of perBooking.values()) k.basis = r3(k.basis + Math.max(p.channel, p.broker));
  k.total = r3(k.channel + k.broker);
  k.net = r3(k.basis - k.total);

  const sorted = (m: Map<string, CommissionRow>) => [...m.values()].sort((a, b) => b.commission - a.commission);
  return { kpis: k, channels: sorted(channels), brokers: sorted(brokers) };
}
