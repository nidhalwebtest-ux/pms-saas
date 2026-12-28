"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, PhoneInput, Select, TextArea, TextField } from "@/components/ui";
import { saveBroker } from "@/app/(main)/dashboard/brokers/actions";

export interface BrokerFormData {
  id: string; name: string; nameAr: string | null; phone: string | null; email: string | null; notes: string | null;
  commissionType: "PERCENT" | "FIXED"; commissionValue: number;
  bankAccountName: string | null; bankName: string | null; accountNumber: string | null; isActive: boolean;
}

export default function BrokerForm({ broker }: { broker?: BrokerFormData }) {
  const t = useTranslations("brokers");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [phone, setPhone] = useState(broker?.phone ?? "");
  const [type, setType] = useState<string>(broker?.commissionType ?? "PERCENT");
  const [active, setActive] = useState(broker?.isActive ?? true);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("phone", phone);
    fd.set("isActive", String(active));
    startTransition(async () => {
      const res = await saveBroker(fd);
      if (!res.ok) { toast.error(t(`errors.${res.error}`)); return; }
      toast.success(t("saved"));
      router.push(`/dashboard/brokers/${res.id}`);
      router.refresh();
    });
  }

  const card = "rounded-xl border border-gray-200 bg-white p-5 shadow-sm space-y-4";
  return (
    <form onSubmit={submit} className="space-y-5">
      {broker && <input type="hidden" name="id" value={broker.id} />}

      <div className={card}>
        <h3 className="text-sm font-semibold text-gray-700">{t("form.details")}</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label={t("form.name")} name="name" required defaultValue={broker?.name ?? ""} />
          <TextField label={t("form.nameAr")} name="nameAr" dir="rtl" defaultValue={broker?.nameAr ?? ""} />
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">{t("form.phone")}</label>
            <PhoneInput name="phone" value={phone} onValueChange={setPhone} />
          </div>
          <TextField label={t("form.email")} name="email" type="email" defaultValue={broker?.email ?? ""} />
        </div>
      </div>

      <div className={card}>
        <div>
          <h3 className="text-sm font-semibold text-gray-700">{t("form.commission")}</h3>
          <p className="text-xs text-gray-500">{t("form.commissionHint")}</p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t("form.type")} name="commissionType" value={type} onChange={(e) => setType(e.target.value)}
            options={[{ value: "PERCENT", label: t("form.percent") }, { value: "FIXED", label: t("form.fixed") }]}
          />
          <TextField
            label={type === "FIXED" ? t("form.valueFixed") : t("form.valuePercent")}
            name="commissionValue" inputMode="decimal" dir="ltr" required
            defaultValue={broker ? String(broker.commissionValue) : ""}
          />
        </div>
      </div>

      <div className={card}>
        <h3 className="text-sm font-semibold text-gray-700">{t("form.bank")}</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField label={t("form.bankAccountName")} name="bankAccountName" defaultValue={broker?.bankAccountName ?? ""} />
          <TextField label={t("form.bankName")} name="bankName" defaultValue={broker?.bankName ?? ""} />
          <TextField label={t("form.accountNumber")} name="accountNumber" dir="ltr" defaultValue={broker?.accountNumber ?? ""} />
        </div>
        <TextArea label={t("form.notes")} name="notes" minRows={2} maxRows={6} defaultValue={broker?.notes ?? ""} />
        {broker && (
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 rounded border-gray-300 text-blue-600" />
            {t("form.active")}
          </label>
        )}
      </div>

      <div className="flex justify-end gap-3">
        <Button type="button" variant="secondary" onClick={() => router.back()}>{t("form.cancel")}</Button>
        <Button type="submit" loading={isPending}>{t("form.save")}</Button>
      </div>
    </form>
  );
}
