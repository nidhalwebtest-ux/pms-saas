"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui";
import type { MergeSelections } from "@/lib/tenant-merge";
import { getMergeFields, mergeTenants, type MergeField } from "./actions";
import type { PairRow, PairTenant } from "./DuplicatesView";

const records = (x: PairTenant) => x.reservations + x.invoices + x.payments;

export default function MergeTenantsModal({
  pair, onClose, onMerged,
}: {
  pair: PairRow;
  onClose: () => void;
  onMerged: () => void;
}) {
  const t = useTranslations("tenants.duplicates");
  const tm = useTranslations("tenants.duplicates.merge");
  const tenants = useTranslations("tenants");
  const [isPending, startTransition] = useTransition();

  // Suggest keeping the record with more history.
  const [keepId, setKeepId] = useState(records(pair.b) > records(pair.a) ? pair.b.id : pair.a.id);
  const [keep, merge] = keepId === pair.a.id ? [pair.a, pair.b] : [pair.b, pair.a];

  const [fields, setFields] = useState<MergeField[] | null>(null);
  const [selections, setSelections] = useState<MergeSelections>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    setFields(null);
    setLoadError(null);
    getMergeFields(keep.id, merge.id)
      .then((res) => {
        if (stale) return;
        if (!res.ok) { setLoadError(t(`errors.${res.error}`)); return; }
        setFields(res.fields);
        setSelections(Object.fromEntries(res.fields.map((f) => [f.key, f.defaultSide])));
      })
      .catch(() => { if (!stale) setLoadError(t("errors.failed")); });
    return () => { stale = true; };
  }, [keep.id, merge.id, t]);

  const label = (f: MergeField, value: string) => {
    const ns = { tenantType: "types", source: "sources", classification: "classifications", preferredPaymentMethod: "paymentMethods" }[f.key as string];
    if (ns && tenants.has(`${ns}.${value}` as never)) return tenants(`${ns}.${value}` as never);
    if (f.key === "gender" && (value === "M" || value === "F")) return tenants(`detail.gender.${value === "M" ? "male" : "female"}`);
    return value;
  };

  const submit = () =>
    startTransition(async () => {
      const res = await mergeTenants(keep.id, merge.id, selections).catch(() => ({ ok: false as const, error: "failed" as const }));
      if (!res.ok) { toast.error(t(`errors.${res.error}`)); return; }
      toast.success(tm("done", { merged: merge.name, kept: keep.name }));
      onMerged();
    });

  return (
    <Modal open onClose={() => { if (!isPending) onClose(); }} size="lg" closeOnBackdrop={false}>
      <ModalHeader title={tm("title")} subtitle={tm("subtitle")} />
      <ModalBody>
        <div className="space-y-5">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-gray-900">{tm("keepWhich")}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {[pair.a, pair.b].map((x) => (
                <label key={x.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${
                  keepId === x.id ? "border-blue-500 bg-blue-50" : "border-gray-200 hover:border-blue-200"}`}>
                  <input type="radio" name="keep" checked={keepId === x.id} disabled={isPending}
                    onChange={() => setKeepId(x.id)} className="mt-1" />
                  <span className="min-w-0 text-sm">
                    <span className="block font-semibold text-gray-900 break-words">{x.name}</span>
                    <span className="block text-gray-500"><bdi dir="ltr">{x.phone}</bdi></span>
                    <span className="block text-xs text-gray-500">
                      {t("records", { reservations: x.reservations, invoices: x.invoices, payments: x.payments })}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {loadError ? (
            <Alert variant="error" description={loadError} />
          ) : !fields ? (
            <p className="text-sm text-gray-500">{tm("loading")}</p>
          ) : fields.length > 0 ? (
            <div>
              <p className="text-sm font-semibold text-gray-900">{tm("chooseValues")}</p>
              <p className="mb-2 text-xs text-gray-500">{tm("chooseHint")}</p>
              <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
                {fields.map((f) => (
                  <fieldset key={f.key} className="p-3">
                    <legend className="float-start mb-1.5 w-full text-xs font-medium text-gray-500">{tm(`fields.${f.key}`)}</legend>
                    <div className="clear-both grid gap-2 sm:grid-cols-2">
                      {(["keep", "merge"] as const).map((side) => (
                        <label key={side} className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-sm ${
                          selections[f.key] === side ? "border-blue-500 bg-blue-50 text-gray-900" : "border-gray-200 text-gray-600"}`}>
                          <input type="radio" name={`field-${f.key}`} checked={selections[f.key] === side} disabled={isPending}
                            onChange={() => setSelections((s) => ({ ...s, [f.key]: side }))} className="mt-0.5" />
                          <bdi className="min-w-0 break-words">{label(f, f[side])}</bdi>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-gray-600">{tm("noConflicts")}</p>
          )}

          {pair.idsDiffer && <Alert variant="warning" description={tm("idsDifferWarning")} />}
          <Alert
            variant="warning"
            title={tm("effectTitle", { merged: merge.name, kept: keep.name })}
            description={tm("effectBody", { reservations: merge.reservations, invoices: merge.invoices, payments: merge.payments })}
          />
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={onClose} disabled={isPending}>{tm("cancel")}</Button>
        <Button variant="destructive" onClick={submit} loading={isPending} disabled={!fields || isPending}>{tm("confirm")}</Button>
      </ModalFooter>
    </Modal>
  );
}
