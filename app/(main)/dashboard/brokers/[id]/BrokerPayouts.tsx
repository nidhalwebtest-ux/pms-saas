"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button, Modal, ModalBody, ModalHeader, Select, TextField } from "@/components/ui";
import BankSelect from "@/components/dashboard/BankSelect";
import { cancelPayout, recordPayout, type BrokerResult } from "../actions";

interface Payout { id: string; amount: number; date: string; method: string; reference: string | null; notes: string | null; cancelled: boolean }

export default function BrokerPayouts({ brokerId, balance, properties, payouts, canPay, canCancel }: {
  brokerId: string; balance: number; properties: { id: string; name: string }[];
  payouts: Payout[]; canPay: boolean; canCancel: boolean;
}) {
  const t = useTranslations("brokers");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"CASH" | "BANK_TRANSFER">("BANK_TRANSFER");
  const [bankAccountId, setBankAccountId] = useState("");
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");

  function openPay() {
    setAmount(balance.toFixed(3)); setReference(""); setNotes(""); setOpen(true);
  }
  function run(action: () => Promise<BrokerResult>, success: string) {
    startTransition(async () => {
      const res = await action().catch((): BrokerResult => ({ ok: false, error: "generic" }));
      if (!res.ok) { toast.error(t(`errors.${res.error}`)); return; }
      toast.success(success);
      setOpen(false); setCancelId(null);
      router.refresh();
    });
  }

  return (
    <section className="bg-white shadow-sm rounded-lg overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-100 bg-gray-50">
        <h2 className="text-sm font-semibold text-gray-700">{t("payouts.title")}</h2>
        {canPay && <Button size="sm" disabled={balance <= 0} onClick={openPay}>{t("payouts.record")}</Button>}
      </div>
      {payouts.length === 0 ? (
        <p className="p-6 text-center text-sm text-gray-500">{t("payouts.empty")}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {payouts.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="min-w-0">
                <span className="text-gray-900">{p.date}</span>
                <span className="text-gray-500"> · {t(`payouts.methods.${p.method}`)}</span>
                {p.reference && <span className="text-gray-500 ltr-numbers"> · {p.reference}</span>}
                {p.notes && <p className="text-xs text-gray-500">{p.notes}</p>}
              </div>
              <div className="flex items-center gap-3">
                {p.cancelled && <Badge tone="neutral" appearance="subtle" size="sm">{t("payouts.cancelled")}</Badge>}
                <span className={`font-semibold ltr-numbers ${p.cancelled ? "text-gray-400 line-through" : "text-gray-900"}`}>{p.amount.toFixed(3)} OMR</span>
                {canCancel && !p.cancelled && (
                  <button type="button" onClick={() => setCancelId(p.id)} className="text-xs font-medium text-red-600 hover:underline">{t("payouts.cancel")}</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {open && (
        <Modal open onClose={() => setOpen(false)} size="md">
          <ModalHeader title={t("payouts.record")} />
          <ModalBody>
            <form className="space-y-4" onSubmit={(e) => {
              e.preventDefault();
              run(() => recordPayout({ brokerId, amount, method, bankAccountId, propertyId, reference, notes }), t("payouts.recorded"));
            }}>
              <TextField label={t("payouts.amount")} helperText={t("payouts.owed", { amount: balance.toFixed(3) })} inputMode="decimal" dir="ltr" required value={amount} onChange={(e) => setAmount(e.target.value)} />
              <Select label={t("payouts.method")} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}
                options={(["BANK_TRANSFER", "CASH"] as const).map((m) => ({ value: m, label: t(`payouts.methods.${m}`) }))} />
              {method === "BANK_TRANSFER"
                ? <BankSelect value={bankAccountId} onChange={setBankAccountId} required />
                : <Select label={t("payouts.building")} value={propertyId} onChange={(e) => setPropertyId(e.target.value)} options={properties.map((p) => ({ value: p.id, label: p.name }))} />}
              <TextField label={t("payouts.reference")} value={reference} onChange={(e) => setReference(e.target.value)} />
              <TextField label={t("form.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} />
              <Button type="submit" fullWidth loading={pending}>{t("payouts.record")}</Button>
            </form>
          </ModalBody>
        </Modal>
      )}
      {cancelId && (
        <Modal open onClose={() => setCancelId(null)} size="sm">
          <ModalHeader title={t("payouts.cancelTitle")} />
          <ModalBody>
            <p className="text-sm text-gray-600">{t("payouts.cancelBody")}</p>
            <div className="mt-5 flex justify-end gap-3">
              <Button type="button" variant="secondary" onClick={() => setCancelId(null)}>{t("payouts.keep")}</Button>
              <Button type="button" variant="destructive" loading={pending} onClick={() => run(() => cancelPayout(cancelId), t("payouts.cancelDone"))}>{t("payouts.cancelTitle")}</Button>
            </div>
          </ModalBody>
        </Modal>
      )}
    </section>
  );
}
