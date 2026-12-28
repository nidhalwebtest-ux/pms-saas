"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert, Button } from "@/components/ui";
import { BOOKING_SOURCES } from "@/lib/commission";
import { updateChannelRates } from "./actions";

export default function ChannelRatesForm({ rates }: { rates: Record<string, string> }) {
  const t = useTranslations("settings.commissions");
  const tSrc = useTranslations("tenants.sources");
  const router = useRouter();
  const [form, setForm] = useState(rates);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const dirty = BOOKING_SOURCES.some((s) => (form[s] ?? "") !== (rates[s] ?? ""));

  function save() {
    setError(null);
    startTransition(async () => {
      const res = await updateChannelRates(form).catch(() => ({ ok: false as const, error: "generic" as const }));
      if (!res.ok) { setError(t(`errors.${res.error}`)); return; }
      toast.success(t("savedToast"));
      router.refresh();
    });
  }

  return (
    <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-900/5 space-y-5">
      <h2 className="font-semibold text-gray-900">{t("channelsTitle")}</h2>
      {error && <Alert variant="error" description={error} />}
      <Alert variant="info" description={t("rules")} />
      <div className="divide-y divide-gray-100">
        {BOOKING_SOURCES.map((s) => (
          <label key={s} className="flex items-center justify-between gap-4 py-2.5">
            <span className="text-sm text-gray-900">{tSrc(s)}</span>
            <span className="flex items-center gap-2" dir="ltr">
              <input inputMode="decimal" placeholder="0" value={form[s] ?? ""} onChange={(e) => setForm((f) => ({ ...f, [s]: e.target.value }))}
                className="w-24 rounded-lg border border-gray-300 px-3 py-2 text-end text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
              <span className="text-sm text-gray-500">%</span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex justify-end border-t border-gray-100 pt-3">
        <Button type="button" onClick={save} loading={pending} disabled={!dirty}>{t("save")}</Button>
      </div>
    </div>
  );
}
