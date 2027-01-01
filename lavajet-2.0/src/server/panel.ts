import { auth } from "../lib/auth";
import panel from "./panel.html?raw";

/** The washer's panel: the same HTML document as version 1, now behind the login. */
export async function renderPanel(request: Request): Promise<Response> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response(null, { status: 302, headers: { Location: "/login", "Cache-Control": "no-store" } });
  // Public values by design (Supabase URL and anon key). "<" is escaped so they cannot close the script.
  const storage = JSON.stringify({
    url: process.env.SUPABASE_URL ?? "",
    key: process.env.SUPABASE_ANON_KEY ?? "",
  }).replaceAll("<", "\\u003c");
  return new Response(panel.replace("/*PHOTO_STORAGE*/{ url: '', key: '' }", () => storage), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
