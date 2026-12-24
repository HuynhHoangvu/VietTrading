import createClient from "openapi-fetch";
import type { paths } from "./schema";
import { MOCK_ENABLED } from "@/lib/config";
import { ApiError, type Problem } from "./problem";
import { expire, getToken, refresh } from "@/lib/auth/session";
import { tr } from "@/i18n/runtime";

/** Dữ liệu giả nạp theo yêu cầu (import động): bản chạy thật không kéo mã mock vào gói trình duyệt. */
// Điều kiện viết thẳng process.env để bản không mock bị bỏ hẳn nhánh import (không phát chunk mock).
export const mockFetchLazy = async (req: Request): Promise<Response> => (await (process.env.NEXT_PUBLIC_API_MOCK === "1" ? import("./mock/handlers") : Promise.reject(new Error(tr("ui.api.client.duLieuGiaDang"))))).mockFetch(req);
const base: typeof fetch = (input, init) => (MOCK_ENABLED ? mockFetchLazy(input instanceof Request ? input : new Request(input, init)) : fetch(input, init));

/** fetch có gắn token, gặp 401 thì refresh MỘT lần rồi gửi lại; vẫn 401 thì xoá phiên (về /login). */
export async function authFetch(req: Request): Promise<Response> {
  const retry = req.clone();
  const t = getToken();
  if (t) req.headers.set("authorization", `Bearer ${t}`);
  let res = await base(req);
  if (res.status !== 401 || !t) return res;
  if (await refresh()) {
    retry.headers.set("authorization", `Bearer ${getToken()}`);
    res = await base(retry);
    if (res.status !== 401) return res;
  }
  expire();
  return res;
}

export const api = createClient<paths>({ baseUrl: typeof window === "undefined" ? "http://localhost/v1" : `${window.location.origin}/v1`, fetch: authFetch });

/** Bóc kết quả openapi-fetch: có data thì trả, còn lại ném ApiError chuẩn hoá (kể cả khi máy chủ trả HTML/không phải JSON). */
export async function unwrap<T>(p: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  let r;
  try { r = await p; } catch (e) { throw e instanceof ApiError ? e : new TypeError(String(e)); }
  if (r.data !== undefined && r.response.ok) return r.data;
  if (r.response.status === 204) return undefined as T;
  const body = r.error as Partial<Problem> | undefined;
  throw new ApiError({ type: body?.type ?? "about:blank", title: body?.title ?? (r.response.statusText || tr("ui.api.client.loi")), status: r.response.status, ...(body && typeof body === "object" ? body : {}) });
}
