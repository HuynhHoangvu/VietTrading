import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Kiểm tra: 401 -> refresh đúng một lần -> gửi lại; refresh hỏng -> xoá phiên.
vi.mock("@/lib/config", () => ({ MOCK_ENABLED: false, GATEWAY_WS_URL: "" }));
const sess = vi.hoisted(() => ({ token: "old" as string | null, refresh: vi.fn(async () => { sess.token = "new"; return true; }), expire: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getToken: () => sess.token, refresh: sess.refresh, expire: sess.expire }));
vi.mock("./mock/handlers", () => ({ mockFetch: vi.fn() }));

import { authFetch } from "./client";

const calls: string[] = [];
beforeEach(() => { calls.length = 0; sess.token = "old"; sess.refresh.mockClear(); sess.expire.mockClear(); });
afterEach(() => vi.unstubAllGlobals());
const stub = (statuses: number[]) => vi.stubGlobal("fetch", vi.fn(async (r: Request) => { calls.push(r.headers.get("authorization") ?? ""); return new Response("{}", { status: statuses.shift() ?? 200 }); }));

describe("authFetch", () => {
  it("401 rồi refresh một lần rồi gửi lại với token mới", async () => {
    stub([401, 200]);
    const res = await authFetch(new Request("http://x/v1/me", { method: "POST", body: "{}" }));
    expect(res.status).toBe(200);
    expect(sess.refresh).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["Bearer old", "Bearer new"]);
    expect(sess.expire).not.toHaveBeenCalled();
  });
  it("vẫn 401 sau refresh -> xoá phiên, không lặp vô hạn", async () => {
    stub([401, 401]);
    const res = await authFetch(new Request("http://x/v1/me"));
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(2);
    expect(sess.expire).toHaveBeenCalledTimes(1);
  });
  it("refresh thất bại -> xoá phiên", async () => {
    stub([401]); sess.refresh.mockResolvedValueOnce(false);
    await authFetch(new Request("http://x/v1/me"));
    expect(sess.expire).toHaveBeenCalled();
  });
  it("không có token mà gặp 401 thì không refresh (chưa đăng nhập)", async () => {
    sess.token = null; stub([401]);
    await authFetch(new Request("http://x/v1/auth/login", { method: "POST", body: "{}" }));
    expect(sess.refresh).not.toHaveBeenCalled();
  });
});
