import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, RT_MAX_AGE, cookieOpts, forbidden, sameOrigin, unavailable } from "../_proxy";

const ROLES = { client: ["DEMO_CLIENT_EMAIL", "DEMO_CLIENT_PASSWORD"], ib: ["DEMO_IB_EMAIL", "DEMO_IB_PASSWORD"], manager: ["DEMO_MANAGER_EMAIL", "DEMO_MANAGER_PASSWORD"], admin: ["DEMO_ADMIN_EMAIL", "DEMO_ADMIN_PASSWORD"] } as const;

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return forbidden();
  const role = ((await req.json().catch(() => ({}))) as { role?: string }).role as keyof typeof ROLES;
  const keys = ROLES[role];
  const email = keys && process.env[keys[0]], password = keys && process.env[keys[1]];
  if (!email || !password) return NextResponse.json({ type: "about:blank", title: "Chưa bật vào thử", status: 404, code: "not_found" }, { status: 404, headers: { "content-type": "application/problem+json" } });
  let up: Response;
  try { up = await fetch(`${API()}/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }), cache: "no-store" }); } catch { return unavailable(); }
  const body = (await up.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; mfa_required?: boolean };
  if (!up.ok || body.mfa_required || !body.access_token || !body.refresh_token) return unavailable();
  const res = NextResponse.json({ access_token: body.access_token, expires_in: body.expires_in });
  res.cookies.set(COOKIE, body.refresh_token, cookieOpts(RT_MAX_AGE));
  return res;
}
