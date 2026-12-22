import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, RT_MAX_AGE, cookieOpts, forbidden, sameOrigin, unavailable } from "../_proxy";

/** Đăng ký: chuyển yêu cầu sang API, nhận cặp token và giữ refresh token trong cookie httpOnly (giống đăng nhập). */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return forbidden();
  let up: Response;
  try { up = await fetch(`${API()}/v1/auth/register`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "" }, body: await req.text(), cache: "no-store" }); } catch { return unavailable(); }
  if (!up.ok) return new NextResponse(await up.text(), { status: up.status, headers: { "content-type": up.headers.get("content-type") ?? "application/problem+json" } });
  const t = (await up.json()) as { access_token: string; refresh_token: string; expires_in: number };
  const res = NextResponse.json({ access_token: t.access_token, expires_in: t.expires_in }, { status: 201 });
  res.cookies.set(COOKIE, t.refresh_token, cookieOpts(RT_MAX_AGE));
  return res;
}
