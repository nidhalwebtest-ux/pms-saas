"use client";

import { useTranslations } from "next-intl";
import { CheckIcon } from "@heroicons/react/24/outline";
import { PasswordField } from "@/components/ui/form/PasswordField";
import { PASSWORD_RULES } from "@/lib/password";

export interface PasswordPairValue { password: string; confirm: string }

/** Password + confirmation with the rules listed underneath. The server checks the same rules. */
export default function PasswordPair({ value, onChange }: { value: PasswordPairValue; onChange: (v: PasswordPairValue) => void }) {
  const t = useTranslations("auth");
  const eye = { showLabel: t("common.showPassword"), hideLabel: t("common.hidePassword") };
  const mismatch = value.confirm.length > 0 && value.password !== value.confirm;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <PasswordField {...eye} label={t("setPassword.password")} name="password" required autoComplete="new-password" value={value.password}
          onChange={(e) => onChange({ ...value, password: e.target.value })} reserveMessageSpace={false} />
        <PasswordField {...eye} label={t("setPassword.confirm")} name="confirmPassword" required autoComplete="new-password" value={value.confirm}
          onChange={(e) => onChange({ ...value, confirm: e.target.value })} error={mismatch ? t("setPassword.errors.passwordsMismatch") : undefined} reserveMessageSpace={false} />
      </div>
      <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {PASSWORD_RULES.map((r) => {
          const met = r.test(value.password);
          return (
            <li key={r.key} className={`flex items-center gap-1.5 text-xs ${met ? "text-green-700" : "text-gray-500"}`}>
              {met ? <CheckIcon className="h-3.5 w-3.5 shrink-0" /> : <span aria-hidden="true" className="mx-1 h-1.5 w-1.5 shrink-0 rounded-full bg-gray-300" />}
              {t(`login.passwordReq.${r.key}`)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
