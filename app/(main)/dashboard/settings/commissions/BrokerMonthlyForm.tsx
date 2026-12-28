"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert, Button } from "@/components/ui";
import { BROKER_PAY_PLANS, type BrokerPayPlan } from "@/lib/commission";
import { updateBrokerMonthlyTerms } from "./actions";

export default function BrokerMonthlyForm({ plan: savedPlan, rate: savedRate }: { plan: BrokerPayPlan; rate: string }) {
  const t = useTranslations("settings.commissions");
  const tc = useTranslations("commission");
  const router = useRouter();
  const [plan, setPlan] = useState(savedPlan);
  const [rate, setRate] = useState(savedRate);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const dirty = plan !== savedPlan || rate !== savedRate;

  function pick(p: BrokerPayPlan) {
    setPlan(p);
    // 100% only makes sense for the one-time fee, so another plan asks for its own percent.
    setRate(p === savedPlan ? savedRate : p === "FIRST_MONTH" ? "100" : "");
  }

  function save() {
    setError(null);
    startTransition(async () => {
      const res = await updateBrokerMonthlyTerms({ plan, rate }).catch(() => ({ ok: false as const, error: "generic" as const }));
      if (!res.ok) { setError(t(`errors.${res.error}`)); return; }
      toast.success(t("savedToast"));
      router.refresh();
    });
  }

  return (
    <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-900/5 space-y-5">
      <h2 className="font-semibold text-gray-900">{t("brokerTitle")}</h2>
      {error && <Alert variant="error" description={error} />}
      <Alert variant="info" description={t("brokerRules")} />
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium text-gray-700">{tc("plan")}</legend>
        {BROKER_PAY_PLANS.map((p) => (
          <label key={p} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${plan === p ? "border-blue-500 bg-blue-50" : "border-gray-200 hover:bg-gray-50"}`}>
            <input type="radio" name="brokerPlan" value={p} checked={plan === p} onChange={() => pick(p)} className="mt-0.5 h-4 w-4 text-blue-600" />
            <span>
              <span className="block text-sm font-medium text-gray-900">{tc(`plans.${p}`)}</span>
              <span className="mt-0.5 block text-xs text-gray-500">{t(`planHints.${p}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="flex items-center justify-between gap-4">
        <span className="text-sm text-gray-900">{t(`ratePercent.${plan}`)}</span>
        <span className="flex items-center gap-2" dir="ltr">
          <input name="brokerRate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)}
            className="w-24 rounded-lg border border-gray-300 px-3 py-2 text-end text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
          <span className="text-sm text-gray-500">%</span>
        </span>
      </label>
      <div className="flex justify-end border-t border-gray-100 pt-3">
        <Button type="button" onClick={save} loading={pending} disabled={!dirty}>{t("save")}</Button>
      </div>
    </section>
  );
}
