import { NextResponse, type NextRequest } from "next/server";
import { API } from "../../_proxy";

const GS_COOKIE = "gs";
/** Bắt đầu đăng nhập Google: xin API địa chỉ uỷ quyền, nhớ `state` trong cookie httpOnly (Lax vì Google chuyển hướng về từ trang khác) rồi chuyển hướng. */
export async function GET(req: NextRequest) {
  const back = (code: string) => NextResponse.redirect(new URL(`/login?error=${code}`, req.url));
  let up: Response;
  try { up = await fetch(`${API()}/v1/auth/google/start`, { method: "POST", cache: "no-store" }); } catch { return back("dependency_unavailable"); }
  if (!up.ok) return back(up.status === 503 ? "google_disabled" : "oauth_failed");
  const { authorization_url: url } = (await up.json()) as { authorization_url: string };
  const state = new URL(url).searchParams.get("state") ?? "";
  if (new URL(url).hostname !== "accounts.google.com" || !state) return back("oauth_failed");
  const res = NextResponse.redirect(url);
  res.cookies.set(GS_COOKIE, state, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/session/google", maxAge: 600 });
  return res;
}
