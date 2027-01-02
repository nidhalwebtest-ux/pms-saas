"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, useConfirmDialog } from "@/components/ui";
import ResetPasswordModal from "../ResetPasswordModal";
import { removeTeamMember, setMemberActive } from "../actions";

export default function AccountActions({ memberId, name, email, active, hasRecords }: {
  memberId: string; name: string; email: string; active: boolean; hasRecords: boolean;
}) {
  const t = useTranslations("settings.team");
  const router = useRouter();
  const confirm = useConfirmDialog();
  const [pending, start] = useTransition();
  const [resetting, setResetting] = useState(false);

  async function toggle() {
    if (active) {
      const { confirmed } = await confirm({
        title: t("account.deactivateTitle", { name }), description: t("account.deactivateBody"),
        tone: "destructive", confirmLabel: t("account.deactivate"), cancelLabel: t("common.cancel"),
      });
      if (!confirmed) return;
    }
    start(async () => {
      const res = await setMemberActive(memberId, !active);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(t(active ? "account.deactivated" : "account.reactivated"));
      router.refresh();
    });
  }

  async function remove() {
    const { confirmed } = await confirm({
      title: t("staff.removeDialogTitle"), description: t("staff.removeDialogDescription", { name }),
      tone: "destructive", confirmLabel: t("staff.removeDialogConfirm"), cancelLabel: t("staff.removeDialogCancel"),
    });
    if (!confirmed) return;
    start(async () => {
      const res = await removeTeamMember(memberId);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(t("account.removed"));
      router.push("/dashboard/settings/team");
      router.refresh();
    });
  }

  const row = (title: string, body: string, button: React.ReactNode) => (
    <div className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-sm font-medium text-gray-900">{title}</p>
        <p className="text-sm text-gray-500">{body}</p>
      </div>
      <div className="shrink-0">{button}</div>
    </div>
  );

  return (
    <section className="divide-y divide-gray-100 rounded-xl bg-white shadow-sm ring-1 ring-gray-200">
      <h2 className="px-6 py-4 text-base font-semibold text-gray-900">{t("account.title")}</h2>
      {row(
        t("password.reset"), t("password.resetBody"),
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setResetting(true)}>{t("password.reset")}</Button>,
      )}
      {row(
        t(active ? "account.deactivate" : "account.reactivate"),
        t(active ? "account.deactivateBody" : "account.reactivateBody"),
        <Button type="button" variant={active ? "destructive" : "primary"} loading={pending} onClick={toggle}>{t(active ? "account.deactivate" : "account.reactivate")}</Button>,
      )}
      {row(
        t("account.remove"),
        t(hasRecords ? "account.removeBlocked" : "account.removeBody"),
        <Button type="button" variant="secondary" disabled={hasRecords || pending} onClick={remove}>{t("account.remove")}</Button>,
      )}
      {resetting && <ResetPasswordModal member={{ id: memberId, name, email }} onClose={() => setResetting(false)} />}
    </section>
  );
}
