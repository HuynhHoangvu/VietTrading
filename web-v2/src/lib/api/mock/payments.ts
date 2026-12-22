import { Decimal } from "decimal.js";
import type { components } from "../schema";

/** Dữ liệu giả cho thanh toán VNPay (sandbox). Trạng thái nằm trong localStorage (khoá mock-payments) vì trang cổng giả /dev/fake-vnpay là một lần tải trang mới. */
type S = components["schemas"];
type Status = S["PaymentStatus"];
export const LIVE_ACCT = 2001;
export const MOCK_FX = "25000", MOCK_MIN = "100000", MOCK_MAX = "100000000";
export const MOCK_NOTICE = "Thanh toán chạy sandbox, tiền không thật; khớp lệnh mô phỏng";
/** Chữ ký hợp lệ của cổng giả; giá trị khác bị coi là sai chữ ký. */
export const MOCK_SIG = "mock-valid-signature";
const KEY = "mock-payments", EXPIRE_MS = 15 * 60_000, IPN_LAG_MS = 3000;

type Intent = S["PaymentIntent"] & { txn_ref: string; settle_at?: number; settle_to?: Status };
interface Store { seq: number; intents: Intent[]; keys: Record<string, { sig: string; id: number }> }

const load = (): Store => { try { return JSON.parse(localStorage.getItem(KEY) ?? "") as Store; } catch { return { seq: 0, intents: [], keys: {} }; } };
const save = (s: Store) => localStorage.setItem(KEY, JSON.stringify(s));
/** Áp dụng kết quả "IPN" đã hẹn và hết hạn theo giờ hiện tại. */
function tick(s: Store): Store {
  const now = Date.now(); let dirty = false;
  for (const i of s.intents) {
    if (i.status !== "created") continue;
    if (i.settle_at && now >= i.settle_at && i.settle_to) { i.status = i.settle_to; if (i.status === "paid") i.paid_at = new Date().toISOString(); delete i.settle_at; delete i.settle_to; dirty = true; }
    else if (!i.settle_at && now >= Date.parse(i.expires_at)) { i.status = "expired"; dirty = true; }
  }
  if (dirty) save(s);
  return s;
}
const pub = ({ txn_ref: _t, settle_at: _a, settle_to: _b, ...i }: Intent): S["PaymentIntent"] => i;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": status >= 400 ? "application/problem+json" : "application/json" } });
const prob = (status: number, title: string, code: string) => json(status, { type: "about:blank", title, status, code } satisfies S["Problem"]);

export const liveEntries = (): S["LedgerEntry"][] => tick(load()).intents.filter((i) => i.status === "paid").map((i) => ({ id: 9000 + i.id, transaction_id: 9000 + i.id, kind: "deposit" as const, amount: i.amount_usd, description: "Nạp tiền qua cổng thanh toán (thử nghiệm)", funding_request_id: null, trade_id: null, created_at: i.paid_at ?? i.created_at })).reverse();
export const liveBalance = (): Decimal => liveEntries().reduce((a, e) => a.plus(e.amount), new Decimal(0));
export const liveSummary = (): S["AccountSummary"] => { const b = liveBalance().toFixed(2); return { account_id: LIVE_ACCT, currency: "USD", balance: b, unrealized_pnl: "0.00", equity: b, margin_used: "0.00", free_margin: b, margin_level: null, margin_call_level: "100", stop_out_level: "50", prices_complete: true, status: "active" }; };

/** Cổng giả báo kết quả cho đơn (thay cho IPN): paid có độ trễ vài giây để thử poll; failed/expired có ngay. */
export function settleFake(txnRef: string, outcome: "paid" | "failed" | "expired"): boolean {
  const s = tick(load()), i = s.intents.find((x) => x.txn_ref === txnRef);
  if (!i || i.status !== "created") return false;
  if (outcome === "paid") { i.settle_at = Date.now() + IPN_LAG_MS; i.settle_to = "paid"; }
  else { i.status = outcome; i.response_code = outcome === "failed" ? "24" : "15"; }
  save(s); return true;
}
export const fakeIntent = (txnRef: string): S["PaymentIntent"] | null => { const i = tick(load()).intents.find((x) => x.txn_ref === txnRef); return i ? pub(i) : null; };

export function handlePayments(path: string, m: string, q: URLSearchParams, body: Record<string, unknown> | null, key: string | null, who: string): Response | null {
  if (!path.startsWith("/payments")) return null;
  const client = who === "client2";
  if (path === "/payments/config" && m === "GET") return json(200, { provider: "vnpay", env: "sandbox", vnd_per_usd: MOCK_FX, min_vnd: MOCK_MIN, max_vnd: MOCK_MAX, notice: MOCK_NOTICE } satisfies S["PaymentConfig"]);
  if (path === "/payments/vnpay/return" && m === "GET") {
    const ref = q.get("vnp_TxnRef") ?? "", i = tick(load()).intents.find((x) => x.txn_ref === ref), ok = q.get("vnp_SecureHash") === MOCK_SIG && !!i;
    return json(200, { signature_valid: ok, status: i?.status ?? "created", payment_id: ok ? i!.id : null } satisfies S["PaymentReturn"]);
  }
  if (path === "/payments" && m === "GET") { const items = client ? tick(load()).intents.map(pub).reverse() : []; return json(200, { page: 1, page_size: 20, total: items.length, items }); }
  const one = /^\/payments\/(\d+)$/.exec(path);
  if (one && m === "GET") { const i = client ? tick(load()).intents.find((x) => x.id === Number(one[1])) : undefined; return i ? json(200, pub(i)) : prob(404, "Không tìm thấy đơn", "not_found"); }
  if (path === "/payments/vnpay/create" && m === "POST") {
    if (!key) return prob(422, "Thiếu Idempotency-Key", "idempotency_key_required");
    if (Number(body?.account_id) !== LIVE_ACCT || !client) return prob(403, "Không phải tài khoản live", "account_not_live");
    const raw = JSON.stringify(body), s = tick(load()), seen = s.keys[key];
    if (seen) return seen.sig === raw ? json(200, { ...pub(s.intents.find((x) => x.id === seen.id)!), payment_url: payUrl(s.intents.find((x) => x.id === seen.id)!) }) : prob(422, "Khoá đã dùng cho nội dung khác", "idempotency_key_reuse");
    let vnd: Decimal; try { vnd = new Decimal(String(body?.amount_vnd)); } catch { return prob(422, "Dữ liệu không hợp lệ", "validation_error"); }
    if (!vnd.isInteger() || vnd.lt(MOCK_MIN) || vnd.gt(MOCK_MAX)) return prob(422, "Số tiền ngoài giới hạn", "payment_amount_out_of_range");
    const now = Date.now(), id = ++s.seq;
    const i: Intent = { id, account_id: LIVE_ACCT, user_id: 7, provider: "vnpay", amount_vnd: vnd.toFixed(0), fx_vnd_per_usd: MOCK_FX, amount_usd: vnd.div(MOCK_FX).toFixed(8), status: "created", response_code: null, funding_request_id: null, created_at: new Date(now).toISOString(), expires_at: new Date(now + EXPIRE_MS).toISOString(), paid_at: null, txn_ref: `MOCK${now}${id}` };
    s.intents.push(i); s.keys[key] = { sig: raw, id }; save(s);
    return json(201, { ...pub(i), payment_url: payUrl(i) } satisfies S["PaymentCreated"]);
  }
  return null;
}
const payUrl = (i: Intent) => `/dev/fake-vnpay?txn_ref=${encodeURIComponent(i.txn_ref)}&amount_vnd=${i.amount_vnd}`;
