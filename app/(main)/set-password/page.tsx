import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { KeyIcon } from "@heroicons/react/24/outline";
import { getAuthUser } from "@/lib/current-user";
import { mustChangePassword } from "@/lib/password";
import { logout } from "../login/actions";
import SetPasswordForm from "./SetPasswordForm";

export default async function SetPasswordPage() {
  const user = await getAuthUser();
  if (!user) redirect("/auth/ended");
  if (!mustChangePassword(user)) redirect("/dashboard");
  const t = await getTranslations("auth.setPassword");

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-100 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-200 sm:p-8">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100"><KeyIcon className="h-6 w-6 text-blue-700" /></div>
        <h1 className="text-xl font-bold text-gray-900">{t("title")}</h1>
        <p className="mb-6 mt-1 text-sm text-gray-500">{t("body")}</p>
        <SetPasswordForm email={user.email ?? ""} />
        <form action={logout} className="mt-4 text-center">
          <button type="submit" className="text-sm text-gray-500 hover:text-gray-900">{t("signOut")}</button>
        </form>
      </div>
    </div>
  );
}
