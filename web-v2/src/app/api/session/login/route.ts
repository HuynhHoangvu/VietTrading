import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, RT_MAX_AGE, cookieOpts, forbidden, sameOrigin, unavailable } from "../_proxy";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return forbidden();
  let up: Response;
  try { up = await fetch(`${API()}/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: await req.text(), cache: "no-store" }); } catch { return unavailable(); }
  if (!up.ok) return new NextResponse(await up.text(), { status: up.status, headers: { "content-type": up.headers.get("content-type") ?? "application/problem+json" } });
  const body = (await up.json()) as { mfa_required?: boolean; mfa_token?: string; access_token: string; refresh_token: string; expires_in: number };
  if (body.mfa_required) return NextResponse.json({ mfa_required: true, mfa_token: body.mfa_token }); // chưa có token: chưa đặt cookie
  const t = body;
  const res = NextResponse.json({ access_token: t.access_token, expires_in: t.expires_in });
  res.cookies.set(COOKIE, t.refresh_token, cookieOpts(RT_MAX_AGE)); // refresh token không bao giờ tới JS
  return res;
}
