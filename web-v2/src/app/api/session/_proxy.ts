import { NextResponse, type NextRequest } from "next/server";

export const API = () => process.env.API_INTERNAL_URL ?? "http://localhost:8000";
export const COOKIE = "rt";
export const cookieOpts = (maxAge: number) => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict" as const, path: "/api/session", maxAge });
/** Chặn CSRF: chỉ nhận yêu cầu cùng nguồn gốc (SameSite=Strict là lớp thứ hai). */
export function sameOrigin(req: NextRequest): boolean {
  const o = req.headers.get("origin");
  return !o || new URL(o).host === req.headers.get("host");
}
export const forbidden = () => NextResponse.json({ type: "about:blank", title: "Nguồn gốc không hợp lệ", status: 403, code: "forbidden_role" }, { status: 403, headers: { "content-type": "application/problem+json" } });
export const unavailable = () => NextResponse.json({ type: "about:blank", title: "Không kết nối được máy chủ", status: 503, code: "dependency_unavailable" }, { status: 503, headers: { "content-type": "application/problem+json" } });
// Refresh token sống 14 ngày theo cookie; máy chủ mới là bên quyết định hiệu lực thật.
export const RT_MAX_AGE = 14 * 24 * 3600;
