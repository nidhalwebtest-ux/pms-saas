"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckCircleIcon, ClipboardDocumentIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { Button, Checkbox, ModalBody, ModalFooter } from "@/components/ui";
import PasswordPair, { type PasswordPairValue } from "@/components/PasswordPair";
import { generatePassword } from "@/lib/password";

export interface PasswordChoice extends PasswordPairValue { mustChange: boolean }
export const NEW_PASSWORD: PasswordChoice = { password: "", confirm: "", mustChange: true };

/** Password, confirmation, "generate", and "must change at first sign-in". */
export function PasswordInputs({ value, onChange }: { value: PasswordChoice; onChange: (v: PasswordChoice) => void }) {
  const t = useTranslations("settings.team.password");
  function generate() {
    const password = generatePassword();
    onChange({ ...value, password, confirm: password });
  }
  return (
    <div className="space-y-3">
      <PasswordPair value={value} onChange={(v) => onChange({ ...value, ...v })} />
      <button type="button" onClick={generate} className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:text-blue-900">
        <SparklesIcon className="h-4 w-4" />{t("generate")}
      </button>
      <div>
        <Checkbox label={t("mustChange")} description={t("mustChangeHint")} checked={value.mustChange} onChange={(e) => onChange({ ...value, mustChange: e.target.checked })} />
      </div>
    </div>
  );
}

/** Shown once after the password is set: what to hand to the employee. */
export function SignInDetails({ title, email, password, onClose }: { title: string; email: string; password: string; onClose: () => void }) {
  const t = useTranslations("settings.team");
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/login`;
  async function copy() {
    try {
      await navigator.clipboard.writeText([url, `${t("fields.email")}: ${email}`, `${t("password.label")}: ${password}`].join("\n"));
      setCopied(true);
    } catch { toast.error(t("errors.generic")); }
  }
  return (
    <>
      <ModalBody className="space-y-4">
        <p className="flex items-center gap-2 text-sm font-medium text-gray-900"><CheckCircleIcon className="h-5 w-5 shrink-0 text-green-600" />{title}</p>
        <dl className="space-y-3 rounded-lg bg-gray-50 p-4 ring-1 ring-gray-200">
          {[[t("password.signInPage"), url], [t("fields.email"), email], [t("password.label"), password]].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-gray-500">{k}</dt>
              <dd className="break-all font-mono text-sm text-gray-900"><bdi dir="ltr">{v}</bdi></dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-gray-500">{t("password.onceNote")}</p>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={copy} leftIcon={<ClipboardDocumentIcon className="h-4 w-4" />}>{t(copied ? "password.copied" : "password.copy")}</Button>
        <Button type="button" onClick={onClose}>{t("password.done")}</Button>
      </ModalFooter>
    </>
  );
}
