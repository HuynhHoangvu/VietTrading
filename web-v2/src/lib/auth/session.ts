"use client";
import { useSyncExternalStore } from "react";
import { MOCK_ENABLED } from "@/lib/config";
import type { components } from "@/lib/api/schema";
import { ApiError, type Problem } from "@/lib/api/problem";
import { tr } from "@/i18n/runtime";
import { getPrefs } from "@/lib/prefs";
import { prefetchTrade } from "@/lib/api/prefetch";
const mockFetch = async (req: Request) => (await (process.env.NEXT_PUBLIC_API_MOCK === "1" ? import("@/lib/api/mock/handlers") : Promise.reject(new Error(tr("ui.auth.session.duLieuGiaDang"))))).mockFetch(req);

/** Phiên đăng nhập. Access token CHỈ nằm trong bộ nhớ trang. Refresh token nằm trong cookie httpOnly do route handler /api/session/* giữ
 *  (JS không đọc được). Ở chế độ dữ liệu giả không có máy chủ nên refresh token giả nằm trong localStorage (chỉ dùng phát triển, không có bí mật thật). */
export type User = components["schemas"]["User"];
interface State { status: "loading" | "anonymous" | "authenticated"; user: User | null }

let token: string | null = null;
let state: State = { status: "loading", user: null };
const listeners = new Set<() => void>();
const set = (s: State) => { state = s; listeners.forEach((l) => l()); };
export const getToken = () => token;
const SERVER_STATE: State = { status: "loading", user: null };
export const useSession = (): State => useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, () => state, () => SERVER_STATE);

const RT_KEY = "mock-rt";
async function problemFrom(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as Partial<Problem> | null;
  return new ApiError({ type: body?.type ?? "about:blank", title: body?.title ?? res.statusText, status: res.status, ...body });
}

async function post(path: "login" | "login/2fa" | "register" | "refresh" | "logout", payload?: unknown): Promise<Response> {
  if (MOCK_ENABLED) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    let body: unknown = payload;
    if (path === "refresh") body = { refresh_token: localStorage.getItem(RT_KEY) ?? "" };
    if (path === "logout" && token) headers.authorization = `Bearer ${token}`;
    const res = await mockFetch(new Request(`http://localhost/v1/auth/${path}`, { method: "POST", headers, body: body ? JSON.stringify(body) : undefined }));
    if (res.ok && path !== "logout") { const t = (await res.clone().json()) as components["schemas"]["TokenPair"] & { mfa_required?: boolean }; if (t.mfa_required) return res; localStorage.setItem(RT_KEY, t.refresh_token); return json({ access_token: t.access_token, expires_in: t.expires_in }); }
    if (path === "logout") localStorage.removeItem(RT_KEY);
    return res;
  }
  return fetch(`/api/session/${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token && path === "logout" ? { authorization: `Bearer ${token}` } : {}) }, body: payload ? JSON.stringify(payload) : undefined, credentials: "same-origin" });
}
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });

async function loadMe(): Promise<User | null> {
  const res = MOCK_ENABLED ? await mockFetch(new Request("http://localhost/v1/me", { headers: { authorization: `Bearer ${token}` } })) : await fetch("/v1/me", { headers: { authorization: `Bearer ${token}` } });
  return res.ok ? ((await res.json()) as User) : null;
}

/** Vai trò đang giữ: tải SONG SONG với /v1/me ngay khi có token; account.tsx lấy kết quả này (một lần) thay vì gọi nối đuôi sau /me. */
let accessP: Promise<{ roles: string[] } | null> | null = null;
export const takeAccess = () => { const p = accessP; accessP = null; return p; };
async function loadAccess(): Promise<{ roles: string[] } | null> {
  try {
    const res = MOCK_ENABLED ? await mockFetch(new Request("http://localhost/v1/me/access", { headers: { authorization: `Bearer ${token}` } })) : await fetch("/v1/me/access", { headers: { authorization: `Bearer ${token}` } });
    return res.ok ? ((await res.json()) as { roles: string[] }) : null;
  } catch { return null; }
}
/** Có token là bắn song song: /me, /me/access và (nếu đang ở trang giao dịch) nến + danh mục hợp đồng. */
function loadSession(): Promise<User | null> {
  accessP = loadAccess();
  if (!MOCK_ENABLED && token) prefetchTrade(token, getPrefs().tf);
  return loadMe();
}

export interface RegisterInput { email: string; password: string; full_name: string; accept_terms: boolean; referral_code?: string }
/** Tạo tài khoản khách rồi đăng nhập luôn (máy chủ trả cặp token). */
export async function register(input: RegisterInput): Promise<User> { return signIn(await post("register", input)); }
export type LoginResult = { user: User } | { mfaToken: string };
/** Bước một. Tài khoản bật 2FA thì trả thử thách (chưa có token), phải gọi loginWithCode. */
export async function login(email: string, password: string): Promise<LoginResult> {
  const res = await post("login", { email, password });
  if (res.ok) { const b = (await res.clone().json()) as { mfa_required?: boolean; mfa_token?: string }; if (b.mfa_required && b.mfa_token) return { mfaToken: b.mfa_token }; }
  return { user: await signIn(res) };
}
/** Vào thử một chạm: máy chủ web giữ tài khoản demo (biến môi trường), trình duyệt không thấy mật khẩu. */
export async function demoLogin(role: "client" | "ib" | "manager" | "admin"): Promise<User> {
  if (MOCK_ENABLED) { const r = await login(`${role}@demo.vn`, "demo12345"); return (r as { user: User }).user; }
  return signIn(await fetch("/api/session/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role }) }));
}
/** Bước hai: mã TOTP 6 số hoặc mã khôi phục. */
export async function loginWithCode(mfaToken: string, code: string): Promise<User> { return signIn(await post("login/2fa", { mfa_token: mfaToken, code })); }
async function signIn(res: Response): Promise<User> {
  if (!res.ok) throw await problemFrom(res);
  token = ((await res.json()) as { access_token: string }).access_token;
  const user = await loadSession();
  if (!user) { token = null; throw new ApiError({ type: "about:blank", title: tr("ui.auth.session.khongDocDuocHo"), status: 500, code: "internal_error" }); }
  set({ status: "authenticated", user });
  return user;
}

let inflight: Promise<boolean> | null = null;
/** Đổi refresh token lấy access token mới; nhiều nơi gọi cùng lúc chỉ gửi một yêu cầu. */
export function refresh(): Promise<boolean> {
  inflight ??= (async () => {
    try {
      const res = await post("refresh");
      if (!res.ok) return false;
      token = ((await res.json()) as { access_token: string }).access_token;
      return true;
    } catch { return false; } finally { setTimeout(() => (inflight = null), 0); }
  })();
  return inflight;
}

/** Gọi khi mở trang: có cookie phiên thì lấy lại access token và hồ sơ, không thì về anonymous. */
export async function bootstrap(): Promise<void> {
  if (state.status !== "loading") return;
  if (await refresh()) { const user = await loadSession(); if (user) return set({ status: "authenticated", user }); }
  token = null; set({ status: "anonymous", user: null });
}

export async function logout(): Promise<void> {
  try { await post("logout"); } catch { /* vẫn xoá phiên phía máy */ }
  expire();
}
/** Xoá phiên phía máy (đăng xuất, hoặc refresh thất bại). */
export function expire(): void { token = null; set({ status: "anonymous", user: null }); }
/** Làm mới hồ sơ (vai trò lấy từ /me, không tin dữ liệu lưu phía máy). */
export async function reloadMe(): Promise<void> { if (!token) return; const user = await loadMe(); if (user) set({ status: "authenticated", user }); }
