import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getAuthUser } from "@/lib/current-user";
import { isDeactivated } from "@/lib/team";

/**
 * Where the dashboard sends a browser whose session was ended on the server (employee
 * deactivated or removed). Clears the auth cookies, then shows the login page.
 * A visitor whose session is still good is sent back, so the link can't log anyone out.
 */
export async function GET(request: Request) {
  const { origin } = new URL(request.url);
  const user = await getAuthUser();
  const disabled = !!user && (await isDeactivated(user.id));
  if (user && !disabled) return NextResponse.redirect(`${origin}/dashboard`);

  const store = await cookies();
  for (const { name } of store.getAll()) if (name.startsWith("sb-")) store.delete(name);
  return NextResponse.redirect(`${origin}/login?error=${disabled ? "account_disabled" : "session_ended"}`);
}
