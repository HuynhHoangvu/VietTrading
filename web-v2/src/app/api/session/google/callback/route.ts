import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, RT_MAX_AGE, cookieOpts } from "../../_proxy";

/** Google chuyển về đây kèm code và state. state phải khớp cookie của CHÍNH trình duyệt này (chống đăng nhập giả mạo), rồi API đổi code lấy token. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams, code = q.get("code") ?? "", state = q.get("state") ?? "";
  const done = (path: string) => { const r = NextResponse.redirect(new URL(path, req.url)); r.cookies.set("gs", "", { path: "/api/session/google", maxAge: 0 }); return r; };
  if (q.get("error")) return done(`/login?error=${q.get("error") === "access_denied" ? "google_cancelled" : "oauth_failed"}`);
  if (!code || !state || state !== req.cookies.get("gs")?.value) return done("/login?error=oauth_failed");
  let up: Response;
  try { up = await fetch(`${API()}/v1/auth/google/exchange`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, state }), cache: "no-store" }); } catch { return done("/login?error=dependency_unavailable"); }
  if (!up.ok) { const p = (await up.json().catch(() => null)) as { code?: string } | null; return done(`/login?error=${encodeURIComponent(p?.code ?? "oauth_failed")}`); }
  const t = (await up.json()) as { refresh_token: string };
  const res = done("/login?google=1");
  res.cookies.set(COOKIE, t.refresh_token, cookieOpts(RT_MAX_AGE));
  return res;
}
