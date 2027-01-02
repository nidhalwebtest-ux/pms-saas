"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui";
import { NEW_PASSWORD, PasswordInputs, SignInDetails } from "./PasswordStep";
import { resetMemberPassword } from "./actions";

export default function ResetPasswordModal({ member, onClose }: { member: { id: string; name: string; email: string }; onClose: () => void }) {
  const t = useTranslations("settings.team");
  const [value, setValue] = useState(NEW_PASSWORD);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await resetMemberPassword(member.id, { password: value.password, confirmPassword: value.confirm, mustChange: value.mustChange });
      if (res.ok) setDone(true); else setError(res.error);
    });
  }

  return (
    <Modal open onClose={onClose} size="lg">
      {done ? (
        <>
          <ModalHeader title={t("password.reset")} subtitle={member.name} />
          <SignInDetails title={t("password.resetDone")} email={member.email} password={value.password} onClose={onClose} />
        </>
      ) : (
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <ModalHeader title={t("password.reset")} subtitle={member.name} />
          <ModalBody className="space-y-4">
            {error && <Alert variant="error" description={error} />}
            <input type="text" name="username" autoComplete="username" value={member.email} readOnly hidden />
            <PasswordInputs value={value} onChange={setValue} />
            <p className="text-xs text-gray-500">{t("password.resetHint")}</p>
          </ModalBody>
          <ModalFooter>
            <Button type="button" variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" loading={pending}>{t("password.reset")}</Button>
          </ModalFooter>
        </form>
      )}
    </Modal>
  );
}
