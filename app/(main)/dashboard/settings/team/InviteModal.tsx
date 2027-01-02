"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { PaperAirplaneIcon } from "@heroicons/react/24/outline";
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader, Select, TextField } from "@/components/ui";
import BuildingPicker, { type BuildingChoice } from "./BuildingPicker";
import { sendInvitation } from "./actions";

export interface InviteRole { id: string; name: string; key: string | null; granted: number; total: number }

export default function InviteModal({
  roles, buildings, allBuildingsAllowed, onClose,
}: {
  roles: InviteRole[];
  buildings: { id: string; name: string }[];
  allBuildingsAllowed: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("settings.team");
  const tRoles = useTranslations("settings.roles");
  const tPerm = useTranslations("settings.rolePermissions");
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState((roles.find((r) => r.key === "STAFF") ?? roles[0])?.id ?? "");
  const [choice, setChoice] = useState<BuildingChoice>({ all: allBuildingsAllowed, propertyIds: [] });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const role = roles.find((r) => r.id === roleId);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await sendInvitation({ email, roleId, ...choice });
      if (!res.ok) { setError(res.error); return; }
      toast.success(res.message);
      router.refresh();
      onClose();
    });
  }

  return (
    <Modal open onClose={onClose} size="lg">
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <ModalHeader title={t("inviteCard.title")} subtitle={t("invite.subtitle")} />
        <ModalBody className="space-y-4">
          {error && <Alert variant="error" description={error} />}
          <TextField label={t("invite.emailLabel")} type="email" required autoFocus autoComplete="off" value={email}
            onChange={(e) => setEmail(e.target.value)} placeholder={t("invite.emailPlaceholder")} reserveMessageSpace={false} />
          <Select label={t("invite.roleLabel")} required value={roleId} onChange={(e) => setRoleId(e.target.value)} reserveMessageSpace={false}
            options={roles.map((r) => ({ value: r.id, label: r.key ? tRoles(r.key) : r.name }))}
            helperText={role && tPerm("accessSummary", { granted: role.granted, total: role.total })} />
          <div>
            <p className="mb-1.5 text-sm font-medium text-gray-700">{t("buildings.title")}</p>
            <BuildingPicker buildings={buildings} value={choice} onChange={setChoice} allowAll={allBuildingsAllowed} />
          </div>
          <p className="text-xs text-gray-500">
            {t.rich("invite.expiryNote", { b: (chunks) => <span className="font-medium text-gray-700">{chunks}</span> })}
          </p>
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" loading={pending} leftIcon={<PaperAirplaneIcon className="h-4 w-4 rtl:-scale-x-100" />}>{t("invite.sendButton")}</Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
