"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, TextField } from "@/components/ui";
import { updateMemberDetails } from "../actions";

const FIELDS = ["firstName", "lastName", "jobTitle", "phone"] as const;
type Values = Record<(typeof FIELDS)[number], string>;

export default function DetailsForm({ member, readOnly }: { member: Values & { id: string; email: string }; readOnly: boolean }) {
  const t = useTranslations("settings.team");
  const router = useRouter();
  const [v, setV] = useState<Values>(member);
  const [pending, start] = useTransition();
  const dirty = FIELDS.some((k) => v[k] !== member[k]);

  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const { firstName, lastName, jobTitle, phone } = v;
      const res = await updateMemberDetails(member.id, { firstName, lastName, jobTitle, phone });
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(t("detail.saved"));
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} className="rounded-xl bg-white shadow-sm ring-1 ring-gray-200">
      <h2 className="border-b border-gray-100 px-6 py-4 text-base font-semibold text-gray-900">{t("detail.detailsTitle")}</h2>
      <div className="grid grid-cols-1 gap-4 p-6 sm:grid-cols-2">
        {FIELDS.map((k) => (
          <TextField
            key={k} id={`member-${k}`} label={t(`fields.${k}`)} value={v[k]} required={k === "firstName"} disabled={readOnly || pending}
            maxLength={k === "phone" ? 30 : 80} reserveMessageSpace={false}
            {...(k === "phone" ? { type: "tel", placeholder: "+968 9000 0000" } : {})}
            onChange={(e) => setV({ ...v, [k]: e.target.value })}
          />
        ))}
        <TextField className="sm:col-span-2" label={t("fields.email")} value={member.email} disabled helperText={t("detail.emailHint")} reserveMessageSpace={false} />
      </div>
      {!readOnly && (
        <div className="flex justify-end border-t border-gray-100 px-6 py-4">
          <Button type="submit" loading={pending} disabled={!dirty || !v.firstName.trim()}>{t("common.save")}</Button>
        </div>
      )}
    </form>
  );
}
