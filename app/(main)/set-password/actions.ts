"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { getAuthUser } from "@/lib/current-user";
import { MUST_CHANGE, mustChangePassword, passwordProblem } from "@/lib/password";

/** First sign-in with a password given by the company: the person replaces it with their own. */
export async function setOwnPassword(_prev: { error?: string }, formData: FormData): Promise<{ error?: string }> {
  const user = await getAuthUser();
  if (!user?.email) redirect("/login");
  // Only for that case; anyone else changes it in their profile, where the current one is asked for.
  if (!mustChangePassword(user)) redirect("/dashboard");

  const t = await getTranslations("auth.setPassword.errors");
  const password = formData.get("password");
  const problem = passwordProblem(password, formData.get("confirmPassword"));
  if (problem) return { error: t(problem) };

  const supabase = await createClient();
  const credentials = { email: user.email, password: password as string };
  // If the new password already works, it is the one they were given.
  const { error: notTheSame } = await supabase.auth.signInWithPassword(credentials);
  if (!notTheSame) return { error: t("samePassword") };

  const { error } = await createAdminClient().auth.admin.updateUserById(user.id, {
    password: credentials.password, app_metadata: { [MUST_CHANGE]: false },
  });
  if (error) { console.error("[set-password] failed:", error.message); return { error: t("failed") }; }

  // Changing a password ends the open sessions, this one included.
  const { error: signInError } = await supabase.auth.signInWithPassword(credentials);
  redirect(signInError ? "/auth/ended" : "/dashboard");
}
