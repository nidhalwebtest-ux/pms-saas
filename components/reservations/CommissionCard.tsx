"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Modal, ModalBody, ModalHeader } from "@/components/ui";
import type { BrokerPayPlan } from "@/lib/commission";
import { useCan } from "@/components/PermissionsProvider";
import CommissionFields, { commissionBody, useCommissionOptions, type CommissionValue } from "./CommissionFields";

export interface CommissionInfo {
  terms: { channelRate: number; brokerId: string | null; brokerType: "PERCENT" | "FIXED"; brokerValue: number };
  basis: number; channel: number; broker: number; brokerOwed: number;
  plan: BrokerPayPlan;
  brokerInfo: { id: string; name: string; nameAr: string | null } | null;
}

export default function CommissionCard({ reservationId, status, monthly, commission: c, onSaved }: {
  reservationId: string; status: string; monthly: boolean; commission: CommissionInfo; onSaved: () => void;
}) {
  const t = useTranslations("commission");
  const locale = useLocale();
  const canEdit = useCan("reservations", "EDIT");
  const [open, setOpen] = useState(false);

  const has = c.terms.channelRate > 0 || !!c.brokerInfo;
  if (!has && !canEdit) return null;
  const owesNothing = status === "CANCELLED" || status === "NO_SHOW";
  const omr = (n: number) => `${(owesNothing ? 0 : n).toFixed(3)} OMR`;
  const brokerName = c.brokerInfo && ((locale === "ar" && c.brokerInfo.nameAr) || c.brokerInfo.name);

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="flex items-center justify-between px-5 py-4 bg-gray-50 border-b border-gray-100">
        <h3 className="font-semibold text-gray-800">{t("title")}</h3>
        {canEdit && <button type="button" onClick={() => setOpen(true)} className="text-sm font-medium text-blue-700 hover:underline">{t(has ? "edit" : "add")}</button>}
      </div>
      <div className="p-5 space-y-2 text-sm">
        {!has && <p className="text-gray-500">{t("none")}</p>}
        {c.terms.channelRate > 0 && (
          <div className="flex justify-between gap-3">
            <span className="text-gray-500">{t("channel")} (<span className="ltr-numbers">{c.terms.channelRate}%</span>)</span>
            <span className="font-medium text-gray-900 ltr-numbers">{omr(c.channel)}</span>
          </div>
        )}
        {brokerName && (
          <div className="flex justify-between gap-3">
            <span className="text-gray-500">{brokerName}{c.terms.brokerType === "PERCENT" && <> (<span className="ltr-numbers">{c.terms.brokerValue}%</span>)</>}</span>
            <span className="font-medium text-gray-900 ltr-numbers">{omr(c.broker)}</span>
          </div>
        )}
        {brokerName && monthly && !owesNothing && (
          <p className="text-xs text-gray-500">
            {t(`planState.${c.plan}`)}{" "}
            {c.brokerOwed !== c.broker && <span>{t("owedSoFar", { owed: c.brokerOwed.toFixed(3), total: c.broker.toFixed(3) })}</span>}
          </p>
        )}
        {has && (c.terms.channelRate > 0 || !monthly || c.plan === "CHECKOUT" || owesNothing) && (
          <p className="border-t border-gray-100 pt-2 text-xs text-gray-500">
            {t("basis", { amount: c.basis.toFixed(3) })}{" "}
            {t(status === "COMPLETED" ? "statePayable" : owesNothing ? "stateNone" : "stateUpcoming")}
          </p>
        )}
      </div>
      {open && <EditModal reservationId={reservationId} monthly={monthly} commission={c} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onSaved(); }} />}
    </div>
  );
}

function EditModal({ reservationId, monthly, commission: c, onClose, onSaved }: {
  reservationId: string; monthly: boolean; commission: CommissionInfo; onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations("commission");
  const options = useCommissionOptions();
  const [saving, setSaving] = useState(false);
  const [value, setValue] = useState<CommissionValue>({
    channelRate: String(c.terms.channelRate),
    brokerId: c.terms.brokerId ?? "",
    brokerType: c.terms.brokerType,
    brokerValue: c.terms.brokerId ? String(c.terms.brokerValue) : "",
    brokerPlan: c.plan,
  });

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/reservations/${reservationId}/commission`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(commissionBody(value, monthly)),
      });
      if (!res.ok) { toast.error(res.status === 400 ? t("invalid") : t("failed")); return; }
      toast.success(t("saved"));
      onSaved();
    } catch {
      toast.error(t("failed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} size="md">
      <ModalHeader title={t("title")} />
      <ModalBody>
        <CommissionFields value={value} onChange={setValue} options={options} currentBroker={c.brokerInfo} monthly={monthly} />
        <p className="mt-4 text-xs text-gray-500">{t(monthly ? "rulesMonthly" : "rules")}</p>
        <Button type="button" className="mt-5" fullWidth loading={saving} onClick={save}>{t("save")}</Button>
      </ModalBody>
    </Modal>
  );
}
