/** Tải sớm dữ liệu trang giao dịch NGAY khi có access token, song song với /v1/me, thay vì đợi React dựng xong rồi gọi lần lượt.
 *  Mỗi mục chỉ dùng một lần (take) và bỏ sau 15 giây; lỗi thì nơi dùng tự gọi lại theo đường thường. */
const store = new Map<string, Promise<unknown>>();
const get = (path: string, token: string) => fetch(`${window.location.origin}/v1${path}`, { headers: { authorization: `Bearer ${token}` } })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
function put(key: string, p: Promise<unknown>) { p.catch(() => undefined); store.set(key, p); setTimeout(() => store.delete(key), 15_000); }

export const candlesKey = (symbol: string, tf: string) => `candles:${symbol}:${tf}`;
export const take = <T>(key: string): Promise<T> | undefined => { const p = store.get(key); store.delete(key); return p as Promise<T> | undefined; };

/** Đang ở /trade/<mã>: tải nến 300 cây của mã trong URL và danh mục hợp đồng ngay, không chờ danh mục xong mới tải nến. */
export function prefetchTrade(token: string, tf: string): void {
  const m = /^\/trade\/([^/]+)/.exec(window.location.pathname);
  if (!m) return;
  put("instruments", get("/instruments", token));
  const symbol = decodeURIComponent(m[1]!).toUpperCase();
  put(candlesKey(symbol, tf), get(`/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${tf}&limit=300`, token));
}
