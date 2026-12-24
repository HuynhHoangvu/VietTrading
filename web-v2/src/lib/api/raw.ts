import { authFetch } from "./client";
import { ApiError } from "./problem";

/** Gọi /v1/* chưa có trong contracts/openapi.yaml (đề xuất ở docs/DE_XUAT_HOP_DONG_PHA1.md). Dùng cùng authFetch (token, refresh, mock) và cùng ApiError với `unwrap`.
 *  Khi hợp đồng có endpoint, chuyển sang `api` sinh từ schema và bỏ lời gọi ở đây. */
export async function call<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown, query?: Record<string, string | number | boolean | undefined | null>): Promise<T> {
  const qs = new URLSearchParams(Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)])).toString();
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  const res = await authFetch(new Request(`${origin}/v1${path}${qs ? `?${qs}` : ""}`, { method, headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
  if (res.status === 204) return undefined as T;
  const json: unknown = await res.json().catch(() => null);
  if (res.ok) return json as T;
  throw new ApiError({ type: "about:blank", title: res.statusText || "Error", status: res.status, ...(json && typeof json === "object" ? json : {}) });
}
