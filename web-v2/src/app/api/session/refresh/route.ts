import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, RT_MAX_AGE, cookieOpts, forbidden, sameOrigin, unavailable } from "../_proxy";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return forbidden();
  const rt = req.cookies.get(COOKIE)?.value;
  const none = () => NextResponse.json({ type: "about:blank", title: "Chưa đăng nhập", status: 401, code: "not_authenticated" }, { status: 401, headers: { "content-type": "application/problem+json" } });
  if (!rt) return none();
  let up: Response;
  try { up = await fetch(`${API()}/v1/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: rt }), cache: "no-store" }); } catch { return unavailable(); }
  if (!up.ok) { const r = new NextResponse(await up.text(), { status: up.status, headers: { "content-type": up.headers.get("content-type") ?? "application/problem+json" } }); if (up.status === 401) r.cookies.delete({ name: COOKIE, path: "/api/session" }); return r; }
  const t = (await up.json()) as { access_token: string; refresh_token: string; expires_in: number };
  const res = NextResponse.json({ access_token: t.access_token, expires_in: t.expires_in });
  res.cookies.set(COOKIE, t.refresh_token, cookieOpts(RT_MAX_AGE)); // refresh dùng một lần: luôn thay cookie bằng token mới
  return res;
}
