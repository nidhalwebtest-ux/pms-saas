"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckIcon } from "@heroicons/react/24/outline";
import { Alert, Button } from "@/components/ui";
import { updateVatSettings } from "./actions";

interface FormState {
  enabled: boolean;
  number: string;
  rate: string;
  pricesInclude: boolean;
  buildings: { id: string; name: string; vatOnDaily: boolean; vatOnMonthly: boolean }[];
}

const inputCls =
  "block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30";
const checkCls = "h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500/30";

export default function VatSettingsForm({ settings }: { settings: FormState }) {
  const t      = useTranslations("settings.vat");
  const router = useRouter();
  const [form, setForm] = useState<FormState>(settings);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const dirty = JSON.stringify(form) !== JSON.stringify(settings);

  function patch(p: Partial<FormState>) {
    setForm((f) => ({ ...f, ...p }));
    setError(null);
  }
  function patchBuilding(id: string, p: { vatOnDaily?: boolean; vatOnMonthly?: boolean }) {
    patch({ buildings: form.buildings.map((b) => (b.id === id ? { ...b, ...p } : b)) });
  }

  function handleSave() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await updateVatSettings(form);
        if (!result.ok) { setError(t(`errors.${result.error}`)); return; }
        toast.success(t("savedToast"));
        router.refresh();
      } catch {
        setError(t("errors.generic"));
      }
    });
  }

  return (
    <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-900/5 space-y-6">
      {error && <Alert variant="error" description={error} />}

      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={form.enabled} onChange={(e) => patch({ enabled: e.target.checked })} className={`mt-0.5 ${checkCls}`} />
        <span className="flex flex-col">
          <span className="text-sm font-medium text-gray-900">{t("enableLabel")}</span>
          <span className="text-xs text-gray-500">{t("enableHint")}</span>
        </span>
      </label>

      {form.enabled && (
        <>
          <Alert variant="info" description={t("newBookingsOnly")} />

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="vat-number" className="block text-sm font-medium text-gray-700 mb-1.5">{t("numberLabel")}</label>
              <input id="vat-number" dir="ltr" maxLength={40} value={form.number} onChange={(e) => patch({ number: e.target.value })} className={inputCls} />
              <p className="mt-1 text-xs text-gray-500">{t("numberHint")}</p>
            </div>
            <div>
              <label htmlFor="vat-rate" className="block text-sm font-medium text-gray-700 mb-1.5">{t("rateLabel")}</label>
              <input id="vat-rate" dir="ltr" inputMode="decimal" value={form.rate} onChange={(e) => patch({ rate: e.target.value })} className={inputCls} />
            </div>
          </div>

          <fieldset>
            <legend className="block text-sm font-medium text-gray-700 mb-2">{t("modeLabel")}</legend>
            <p className="text-xs text-gray-500 mb-2">{t("modeShared")}</p>
            <div className="space-y-2">
              {[true, false].map((value) => {
                const key = value ? "included" : "added";
                const active = form.pricesInclude === value;
                return (
                  <label key={key} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition ${active ? "border-blue-500 bg-blue-50/40 ring-1 ring-blue-500/30" : "border-gray-300 bg-white hover:border-gray-400"}`}>
                    <input type="radio" name="vatMode" checked={active} onChange={() => patch({ pricesInclude: value })} className="mt-0.5 h-4 w-4 text-blue-600 focus:ring-blue-500/30" />
                    <span className="flex flex-col">
                      <span className="text-sm font-medium text-gray-800">{t(`mode.${key}.title`)}</span>
                      <span className="text-xs text-gray-500">{t(`mode.${key}.desc`)}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div>
            <h2 className="text-sm font-medium text-gray-700">{t("buildingsLabel")}</h2>
            <p className="text-xs text-gray-500 mb-3">{t("buildingsHint")}</p>
            {form.buildings.length === 0 ? (
              <p className="text-sm text-gray-500">{t("noBuildings")}</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-50 text-xs text-gray-500">
                    <tr>
                      <th className="px-3 py-2 text-start font-medium">{t("colBuilding")}</th>
                      <th className="px-3 py-2 text-center font-medium">{t("colDaily")}</th>
                      <th className="px-3 py-2 text-center font-medium">{t("colMonthly")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {form.buildings.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 text-gray-900">{b.name}</td>
                        <td className="px-3 py-2 text-center">
                          <input type="checkbox" aria-label={`${b.name}: ${t("colDaily")}`} checked={b.vatOnDaily} onChange={(e) => patchBuilding(b.id, { vatOnDaily: e.target.checked })} className={checkCls} />
                        </td>
                        <td className="px-3 py-2 text-center">
                          <input type="checkbox" aria-label={`${b.name}: ${t("colMonthly")}`} checked={b.vatOnMonthly} onChange={(e) => patchBuilding(b.id, { vatOnMonthly: e.target.checked })} className={checkCls} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
        {dirty && (
          <button type="button" onClick={() => { setForm(settings); setError(null); }} disabled={isPending}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            {t("revert")}
          </button>
        )}
        <Button type="button" onClick={handleSave} loading={isPending} disabled={!dirty} leftIcon={<CheckIcon className="h-4 w-4" />}>
          {t("save")}
        </Button>
      </div>
    </div>
  );
}
