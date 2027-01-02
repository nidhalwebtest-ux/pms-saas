"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
// direct imports: the "@/components/ui" barrel pulls the whole UI kit into this bundle
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/Button";
import PasswordPair from "@/components/PasswordPair";
import { setOwnPassword } from "./actions";

export default function SetPasswordForm({ email }: { email: string }) {
  const t = useTranslations("auth.setPassword");
  const [state, action, pending] = useActionState(setOwnPassword, {});
  const [value, setValue] = useState({ password: "", confirm: "" });

  return (
    <form action={action} className="space-y-4">
      {state.error && <Alert variant="error" description={state.error} />}
      {/* lets the browser's password manager save the new password under the right account */}
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      <PasswordPair value={value} onChange={setValue} />
      <Button type="submit" loading={pending} className="w-full">{t("submit")}</Button>
    </form>
  );
}
