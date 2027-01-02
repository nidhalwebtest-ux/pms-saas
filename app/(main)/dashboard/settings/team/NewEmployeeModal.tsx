"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { PaperAirplaneIcon } from "@heroicons/react/24/outline";
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader, Select, TextField } from "@/components/ui";
import BuildingPicker, { type BuildingChoice } from "./BuildingPicker";
import { NEW_PASSWORD, PasswordInputs, SignInDetails } from "./PasswordStep";
import { createMember, sendInvitation } from "./actions";

export interface InviteRole { id: string; name: string; key: string | null; granted: number; total: number }
const DETAILS = ["firstName", "lastName", "jobTitle", "phone"] as const;

/** New employee: either with a password set here, or by an emailed invitation. */
export default function NewEmployeeModal({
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
  const [mode, setMode] = useState<"password" | "invite">("password");
  const [details, setDetails] = useState({ firstName: "", lastName: "", jobTitle: "", phone: "" });
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState(NEW_PASSWORD);
  const [roleId, setRoleId] = useState((roles.find((r) => r.key === "STAFF") ?? roles[0])?.id ?? "");
  const [choice, setChoice] = useState<BuildingChoice>({ all: allBuildingsAllowed, propertyIds: [] });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const role = roles.find((r) => r.id === roleId);
  const withPassword = mode === "password";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const access = { email, roleId, ...choice };
      const res = withPassword
        ? await createMember({ ...access, ...details, password: pw.password, confirmPassword: pw.confirm, mustChange: pw.mustChange })
        : await sendInvitation(access);
      if (!res.ok) { setError(res.error); return; }
      router.refresh();
      if (withPassword) { setDone(true); return; }
      toast.success(res.message);
      onClose();
    });
  }

  if (done) return (
    <Modal open onClose={onClose} size="lg">
      <ModalHeader title={t("newEmployee.title")} />
      <SignInDetails title={t("newEmployee.created", { name: details.firstName })} email={email.trim().toLowerCase()} password={pw.password} onClose={onClose} />
    </Modal>
  );

  const way = (m: typeof mode, label: string, hint: string) => (
    <label className={`flex flex-1 cursor-pointer items-start gap-2.5 rounded-lg border p-3 ${mode === m ? "border-blue-500 bg-blue-50" : "border-gray-200"}`}>
      <input type="radio" name="sign-in-way" checked={mode === m} onChange={() => { setMode(m); setError(null); }} className="mt-0.5 h-4 w-4 accent-blue-600" />
      <span>
        <span className="block text-sm font-medium text-gray-900">{label}</span>
        <span className="block text-xs text-gray-500">{hint}</span>
      </span>
    </label>
  );

  return (
    <Modal open onClose={onClose} size="lg">
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <ModalHeader title={t("newEmployee.title")} />
        <ModalBody className="space-y-5">
          {error && <Alert variant="error" description={error} />}
          <fieldset className="flex flex-col gap-3 sm:flex-row">
            <legend className="sr-only">{t("newEmployee.way")}</legend>
            {way("password", t("newEmployee.withPassword"), t("newEmployee.withPasswordHint"))}
            {way("invite", t("newEmployee.byEmail"), t("newEmployee.byEmailHint"))}
          </fieldset>
          {withPassword && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {DETAILS.map((k) => (
                <TextField key={k} id={`new-${k}`} label={t(`fields.${k}`)} required={k === "firstName"} autoComplete="off" value={details[k]}
                  maxLength={k === "phone" ? 30 : 80} reserveMessageSpace={false}
                  {...(k === "phone" ? { type: "tel", placeholder: "+968 9000 0000" } : {})}
                  onChange={(e) => setDetails({ ...details, [k]: e.target.value })} />
              ))}
            </div>
          )}
          <TextField id="new-email" label={t("invite.emailLabel")} type="email" required autoComplete="off" value={email}
            onChange={(e) => setEmail(e.target.value)} placeholder={t("invite.emailPlaceholder")} reserveMessageSpace={false}
            helperText={withPassword ? t("newEmployee.emailHint") : undefined} />
          <Select label={t("invite.roleLabel")} required value={roleId} onChange={(e) => setRoleId(e.target.value)} reserveMessageSpace={false}
            options={roles.map((r) => ({ value: r.id, label: r.key ? tRoles(r.key) : r.name }))}
            helperText={role && tPerm("accessSummary", { granted: role.granted, total: role.total })} />
          <div>
            <p className="mb-1.5 text-sm font-medium text-gray-700">{t("buildings.title")}</p>
            <BuildingPicker buildings={buildings} value={choice} onChange={setChoice} allowAll={allBuildingsAllowed} />
          </div>
          {withPassword && <PasswordInputs value={pw} onChange={setPw} />}
          {!withPassword && (
            <p className="text-xs text-gray-500">
              {t.rich("invite.expiryNote", { b: (chunks) => <span className="font-medium text-gray-700">{chunks}</span> })}
            </p>
          )}
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          {withPassword
            ? <Button type="submit" loading={pending}>{t("newEmployee.create")}</Button>
            : <Button type="submit" loading={pending} leftIcon={<PaperAirplaneIcon className="h-4 w-4 rtl:-scale-x-100" />}>{t("invite.sendButton")}</Button>}
        </ModalFooter>
      </form>
    </Modal>
  );
}
