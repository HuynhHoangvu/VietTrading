import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, forbidden, sameOrigin } from "../_proxy";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return forbidden();
  const auth = req.headers.get("authorization");
  // Gọi /auth/logout để thu hồi phiên phía máy chủ; lỗi mạng không chặn việc xoá cookie.
  if (auth) await fetch(`${API()}/v1/auth/logout`, { method: "POST", headers: { authorization: auth }, cache: "no-store" }).catch(() => null);
  const res = new NextResponse(null, { status: 204 });
  res.cookies.delete({ name: COOKIE, path: "/api/session" });
  return res;
}
