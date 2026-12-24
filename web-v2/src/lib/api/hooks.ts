"use client";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, authFetch, unwrap } from "./client";
import { take } from "./prefetch";
import { ApiError, type Problem } from "./problem";
import type { components } from "./schema";
import type { Instrument } from "@/lib/market/ticker";
import { parseFundStatus } from "@/lib/demo/fund";
import { parseSentiment, SENTIMENT_ENDPOINT } from "@/lib/market/sentiment";
import { tr } from "@/i18n/runtime";

type S = components["schemas"];
export const qk = {
  instruments: ["instruments"] as const,
  summary: (a: number) => ["summary", a] as const,
  positions: (a: number, st: string) => ["positions", a, st] as const,
  orders: (a: number) => ["orders", a] as const,
  ledger: (a: number) => ["ledger", a] as const,
  funding: ["funding"] as const,
  book: (s: string) => ["book", s] as const,
  trades: (s: string) => ["trades", s] as const,
  spark: (s: string) => ["spark", s] as const,
};

/** refetchMs: làm mới giá 24h của danh sách (trang Thị trường); không truyền thì chỉ tải một lần mỗi 5 phút. */
const fetchInstruments = () => unwrap(api.GET("/instruments"));
export const useInstruments = (refetchMs?: number) => useQuery({ queryKey: qk.instruments, queryFn: async () => { const early = take<Awaited<ReturnType<typeof fetchInstruments>>>("instruments"); if (early) { try { return await early; } catch { /* tải sớm lỗi: gọi lại theo đường thường */ } } return fetchInstruments(); }, staleTime: refetchMs ? refetchMs / 2 : 5 * 60_000, refetchInterval: refetchMs ?? false });
/** Giá của MỘT hợp đồng qua REST (dùng khi gateway không phát mã này): GET /instruments?q=&limit= rồi lấy đúng mã. Làm mới mỗi 3 giây. */
export const useTickerPoll = (symbol: string, enabled: boolean) => useQuery({
  queryKey: ["ticker", symbol], enabled, refetchInterval: 3000, staleTime: 2000,
  queryFn: async () => {
    const res = await authFetch(new Request(`${window.location.origin}/v1/instruments?q=${encodeURIComponent(symbol)}&limit=5`));
    if (!res.ok) throw new ApiError((await res.json().catch(() => ({ title: tr("ui.api.hooks.loi"), status: res.status }))) as Problem);
    return ((await res.json()) as Instrument[]).find((x) => x.symbol === symbol) ?? null;
  },
});
export const useSummary = (a: number | undefined, poll = false) =>
  useQuery({ queryKey: qk.summary(a ?? 0), enabled: !!a, queryFn: () => unwrap(api.GET("/ledger/balance", { params: { query: { account_id: a! } } })), refetchInterval: poll ? 4000 : false });
export const usePositions = (a: number | undefined, status: "open" | "closed", poll = false) =>
  useQuery({ queryKey: qk.positions(a ?? 0, status), enabled: !!a, queryFn: () => unwrap(api.GET("/positions", { params: { query: { account_id: a!, status } } })), refetchInterval: poll ? 4000 : false });
export const useOrders = (a: number | undefined, poll = false) =>
  useQuery({ queryKey: qk.orders(a ?? 0), enabled: !!a, queryFn: () => unwrap(api.GET("/orders", { params: { query: { account_id: a!, page_size: 100 } } })), refetchInterval: poll ? 4000 : false });
export const useLedger = (a: number | undefined) =>
  useQuery({ queryKey: qk.ledger(a ?? 0), enabled: !!a, queryFn: () => unwrap(api.GET("/ledger/entries", { params: { query: { account_id: a!, page_size: 50 } } })) });
export const useFunding = () => useQuery({ queryKey: qk.funding, queryFn: () => unwrap(api.GET("/funding-requests", { params: { query: { page_size: 20 } } })) });
/** Làm mới có kiểm soát tần suất: sổ lệnh 2 giây, lịch sử khớp 4 giây; ngừng khi tab ẩn (mặc định của TanStack Query). */
export const useOrderBook = (symbol: string, depth = 20, enabled = true) =>
  useQuery({ enabled, queryKey: qk.book(symbol), queryFn: () => unwrap(api.GET("/market/orderbook", { params: { query: { symbol, depth } } })), refetchInterval: 2000, staleTime: 1500 });
export const useTrades = (symbol: string, enabled = true) =>
  useQuery({ enabled, queryKey: qk.trades(symbol), queryFn: () => unwrap(api.GET("/market/trades", { params: { query: { symbol, limit: 50 } } })), refetchInterval: 4000, staleTime: 3000 });
/** 24 nến 1 giờ gần nhất: đường mini, thay đổi và cao/thấp/khối lượng 24h (hợp đồng chưa có endpoint ticker 24h). */
export const useSpark = (symbol: string) =>
  useQuery({ queryKey: qk.spark(symbol), queryFn: () => unwrap(api.GET("/candles", { params: { query: { symbol, timeframe: "1h", limit: 24 } } })), staleTime: 60_000 });

const refreshTrading = (qc: QueryClient, a: number) => Promise.all(["summary", "positions", "orders", "ledger"].map((k) => qc.invalidateQueries({ queryKey: [k, a] })));

export const usePlaceOrder = (a: number) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, key }: { body: S["OrderCreate"]; key: string }) => unwrap(api.POST("/orders", { params: { header: { "Idempotency-Key": key } }, body })),
    onSettled: () => refreshTrading(qc, a),
  });
};
export const useCancelOrder = (a: number) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, key }: { id: number; key: string }) => unwrap(api.POST("/orders/{id}/cancel", { params: { path: { id }, header: { "Idempotency-Key": key } } })),
    onSettled: () => refreshTrading(qc, a),
  });
};
export const useClosePosition = (a: number) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, key }: { id: number; key: string }) => unwrap(api.POST("/positions/{id}/close", { params: { path: { id }, header: { "Idempotency-Key": key } } })),
    onSettled: () => refreshTrading(qc, a),
  });
};
export const useCreateFunding = (a: number) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, key }: { body: S["FundingCreate"]; key: string }) => unwrap(api.POST("/funding-requests", { params: { header: { "Idempotency-Key": key } }, body })),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: qk.funding }), refreshTrading(qc, a)]),
  });
};

export const DEMO_ENDPOINTS = { fund: "/v1/demo/fund-account", reset: "/v1/demo/reset-account", status: "/v1/demo/fund-status" } as const;
async function demoPost(path: string, account_id: number, key: string): Promise<unknown> {
  const res = await authFetch(new Request(`${typeof window === "undefined" ? "http://localhost" : window.location.origin}${path}`, { method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": key }, body: JSON.stringify({ account_id }) }));
  if (res.ok) return res.json().catch(() => ({}));
  const body = (await res.json().catch(() => null)) as Partial<Problem> | null;
  throw new ApiError({ type: body?.type ?? "about:blank", title: body?.title ?? res.statusText, status: res.status, ...body });
}
export const useDemoAction = (kind: "fund" | "reset", a: number) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ key }: { key: string }) => demoPost(DEMO_ENDPOINTS[kind], a, key), onSettled: () => Promise.all([refreshTrading(qc, a), qc.invalidateQueries({ queryKey: ["fund-status", a] })]) });
};
/** Mở tài khoản demo cho khách đang có tài khoản Live (gọi lặp trả lại cùng tài khoản). Trả về tài khoản demo. */
export const useOpenDemo = () => useMutation({
  mutationFn: async (): Promise<{ id: number; currency: string; mode: "demo" }> => {
    const res = await authFetch(new Request(`${typeof window === "undefined" ? "http://localhost" : window.location.origin}/v1/demo/open-account`, { method: "POST" }));
    if (res.ok) return res.json();
    const body = (await res.json().catch(() => null)) as Partial<Problem> | null;
    throw new ApiError({ type: body?.type ?? "about:blank", title: body?.title ?? res.statusText, status: res.status, ...body });
  },
});
/** Gọi /me/* (sửa hồ sơ, đổi mật khẩu, đăng xuất thiết bị khác) và ném ApiError chuẩn hoá nếu lỗi. */
async function meCall<T>(method: "PATCH" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await authFetch(new Request(`${typeof window === "undefined" ? "http://localhost" : window.location.origin}/v1${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
  const p = (await res.json().catch(() => null)) as Partial<Problem> | null;
  throw new ApiError({ type: p?.type ?? "about:blank", title: p?.title ?? res.statusText, status: res.status, ...p });
}
export const useUpdateProfile = () => useMutation({ mutationFn: (b: { full_name?: string; phone?: string }) => meCall<components["schemas"]["User"]>("PATCH", "/me", b) });
export const useChangePassword = () => useMutation({ mutationFn: (b: { current_password: string; new_password: string }) => meCall<void>("POST", "/me/password", b) });
export const useRevokeOtherSessions = () => useMutation({ mutationFn: () => meCall<{ revoked: number }>("POST", "/me/sessions/revoke-others") });
/** Tổng tiền ảo đã nhận / hạn mức / còn lại. Máy chủ chưa có endpoint (404) hoặc trả thiếu trường thì trả null: giao diện không tự suy ra số. */
export const useFundStatus = (a: number | undefined) => useQuery({
  queryKey: ["fund-status", a ?? 0], enabled: !!a, retry: false, staleTime: 10_000,
  queryFn: async () => {
    const res = await authFetch(new Request(`${typeof window === "undefined" ? "http://localhost" : window.location.origin}${DEMO_ENDPOINTS.status}?account_id=${a}`));
    return res.ok ? parseFundStatus(await res.json().catch(() => null)) : null;
  },
});

/** Chỉ số Sợ hãi và Tham lam (cả thị trường crypto). Máy chủ chưa có endpoint (404) thì null và giao diện ẩn khối này. */
export const useSentiment = () => useQuery({
  queryKey: ["sentiment"], retry: false, staleTime: 10 * 60_000,
  queryFn: async () => {
    const res = await authFetch(new Request(`${typeof window === "undefined" ? "http://localhost" : window.location.origin}${SENTIMENT_ENDPOINT}`));
    return res.ok ? parseSentiment(await res.json().catch(() => null)) : null;
  },
});
