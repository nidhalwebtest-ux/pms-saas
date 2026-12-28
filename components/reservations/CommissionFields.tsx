"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Select, TextField } from "@/components/ui";
import { BROKER_PAY_PLANS, type BrokerPayPlan } from "@/lib/commission";

export interface CommissionValue {
  /** Null = not set yet; the server applies the source's default. */
  channelRate: string | null;
  brokerId: string;
  brokerType: "PERCENT" | "FIXED";
  brokerValue: string;
  /** Only used on monthly stays. */
  brokerPlan: BrokerPayPlan;
}
export const EMPTY_COMMISSION: CommissionValue = { channelRate: null, brokerId: "", brokerType: "PERCENT", brokerValue: "", brokerPlan: "CHECKOUT" };

export interface CommissionOptions {
  channelRates: Record<string, number>;
  /** Default broker terms on monthly stays. */
  monthly: { plan: BrokerPayPlan; rate: number };
  brokers: { id: string; name: string; nameAr: string | null; commissionType: "PERCENT" | "FIXED"; commissionValue: number }[];
}

/** Channel defaults + active brokers (null until loaded). */
export function useCommissionOptions(): CommissionOptions | null {
  const [options, setOptions] = useState<CommissionOptions | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/commission-options")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d) setOptions(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return options;
}

/** The API body for a commission value. */
export function commissionBody(v: CommissionValue, monthly: boolean) {
  return {
    ...(v.channelRate === null ? {} : { channelRate: v.channelRate.trim() || "0" }),
    brokerId: v.brokerId || null,
    brokerType: v.brokerType,
    brokerValue: v.brokerValue.trim() || "0",
    ...(monthly ? { brokerPlan: v.brokerPlan } : {}),
  };
}

export default function CommissionFields({ value, onChange, options, currentBroker, monthly }: {
  value: CommissionValue;
  onChange: (v: CommissionValue) => void;
  options: CommissionOptions | null;
  monthly: boolean;
  /** The booking's saved broker, listed even when deactivated since. */
  currentBroker?: { id: string; name: string; nameAr: string | null } | null;
}) {
  const t = useTranslations("commission");
  const locale = useLocale();
  const nameOf = (b: { name: string; nameAr: string | null }) => (locale === "ar" && b.nameAr) || b.name;
  const brokers = options?.brokers ?? [];
  const choices = [
    ...(currentBroker && !brokers.some((b) => b.id === currentBroker.id) ? [currentBroker] : []),
    ...brokers,
  ];

  function pickBroker(id: string) {
    const b = brokers.find((x) => x.id === id);
    if (!b || !options) { onChange({ ...value, brokerId: id }); return; }
    // Monthly stays use the company's monthly terms, daily stays the broker's own.
    onChange({
      ...value, brokerId: id,
      ...(monthly
        ? { brokerType: "PERCENT", brokerValue: String(options.monthly.rate), brokerPlan: options.monthly.plan }
        : { brokerType: b.commissionType, brokerValue: String(b.commissionValue), brokerPlan: "CHECKOUT" }),
    });
  }

  // Switching the booking between daily and monthly changes which terms apply.
  const lastMonthly = useRef(monthly);
  useEffect(() => {
    if (lastMonthly.current === monthly) return;
    lastMonthly.current = monthly;
    if (value.brokerId) pickBroker(value.brokerId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthly]);

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <TextField
        label={t("channelRate")} inputMode="decimal" dir="ltr" placeholder="0" reserveMessageSpace={false}
        value={value.channelRate ?? ""} onChange={(e) => onChange({ ...value, channelRate: e.target.value })}
      />
      {choices.length > 0 && (
        <Select
          label={t("broker")} value={value.brokerId} onChange={(e) => pickBroker(e.target.value)} reserveMessageSpace={false}
          options={[{ value: "", label: t("noBroker") }, ...choices.map((b) => ({ value: b.id, label: nameOf(b) }))]}
        />
      )}
      {value.brokerId && (
        <>
          {monthly && (
            <Select
              label={t("plan")} value={value.brokerPlan} reserveMessageSpace={false}
              onChange={(e) => {
                const brokerPlan = e.target.value as BrokerPayPlan;
                // The old percent rarely suits another plan, so it is asked for again.
                onChange({
                  ...value, brokerPlan, brokerType: "PERCENT",
                  brokerValue: brokerPlan === options?.monthly.plan ? String(options.monthly.rate) : brokerPlan === "FIRST_MONTH" ? "100" : "",
                });
              }}
              options={BROKER_PAY_PLANS.map((p) => ({ value: p, label: t(`plans.${p}`) }))}
            />
          )}
          {!(monthly && value.brokerPlan === "MONTHLY") && <Select
            label={t("brokerType")} value={value.brokerType} reserveMessageSpace={false}
            onChange={(e) => onChange({ ...value, brokerType: e.target.value as CommissionValue["brokerType"], brokerValue: "" })}
            options={[{ value: "PERCENT", label: t("percent") }, { value: "FIXED", label: t("fixed") }]}
          />}
          <TextField
            label={value.brokerType === "FIXED" ? t("brokerAmount") : t("brokerRate")} inputMode="decimal" dir="ltr" placeholder="0" reserveMessageSpace={false}
            value={value.brokerValue} onChange={(e) => onChange({ ...value, brokerValue: e.target.value })}
          />
        </>
      )}
    </div>
  );
}
