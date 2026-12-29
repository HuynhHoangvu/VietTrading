import { Decimal } from "decimal.js";
import { makeScenario } from "@/features/analysis/fixtures";
import { INSTRUMENTS, instrumentOf, livePrice, TF_SEC, makeCandles, makeOrderBook, makeTrades, quote, scenario, type Quote, type S } from "./data";
import { DEMO_FUND_LIMIT, grantAmount, MOCK_INITIAL_GRANT } from "@/lib/demo/fund";
import { handlePayments, LIVE_ACCT, liveEntries, liveSummary } from "./payments";
import { handleCrm, referralName } from "./crm";
import { handleOrg } from "./org";
import { handleCommission } from "./commission";
import { handleFinance } from "./finance";
import { handleOutbox } from "./outbox";
import { handleSupport } from "./support";
import { handleProducts } from "./products";
import { handlePartner } from "./partner";
import { handlePipeline } from "./pipeline";

/** Bộ định tuyến fetch giả cho các endpoint /v1 mà terminal dùng (hợp đồng contracts/openapi.yaml + /demo/* dự kiến).
 *  Trạng thái nằm trong bộ nhớ: tải lại trang là về ban đầu. Kịch bản (localStorage mock-scenario): default, empty, margin_call, stale, halted, error, forbidden, rate_limited. */
type Role = "client" | "client2" | "ib" | "support" | "risk" | "manager" | "admin";
const D = (v: Decimal.Value) => new Decimal(v);
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: status === 204 ? headers : { "content-type": status >= 400 ? "application/problem+json" : "application/json", ...headers } });
const prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => json(status, { type: "about:blank", title, status, code, detail, errors } satisfies S["Problem"]);
const page = <T,>(all: T[], q: URLSearchParams) => {
  const p = Math.max(1, Number(q.get("page") ?? 1)), size = Math.min(200, Math.max(1, Number(q.get("page_size") ?? 50)));
  return { page: p, page_size: size, total: all.length, items: all.slice((p - 1) * size, p * size) };
};

// client2 (client2@demo.test): khách có thêm tài khoản Live (thanh toán thử nghiệm). Hợp đồng TradingAccount chưa có `mode`, đề xuất thêm.
const LIVE_ACCOUNT = { id: LIVE_ACCT, currency: "USD", leverage: 100, status: "active", mode: "live" } as S["TradingAccount"];
let sec: S["SecurityState"] = { two_factor: false, recovery_codes_left: 0, email_verified: false, mail_enabled: true };
const USERS: Record<Role, S["User"]> = {
  admin: { id: 1, email: "admin@demo.vn", full_name: "Nguyễn Quản Trị", role: "admin", status: "active" },
  manager: { id: 2, email: "manager@demo.vn", full_name: "Trần Quản Lý", role: "manager", status: "active" },
  ib: { id: 3, email: "ib@demo.vn", full_name: "Lê Minh Đại Lý", role: "ib", status: "active" },
  client: { id: 4, email: "client@demo.vn", full_name: "Phạm Khách Hàng", role: "client", status: "active", accounts: [{ id: 1004, currency: "USD", leverage: 100, status: "active" }] },
  client2: { id: 7, email: "client2@demo.test", full_name: "Phạm Khách Hai", role: "client", status: "active", accounts: [{ id: 1004, currency: "USD", leverage: 100, status: "active", mode: "demo" } as S["TradingAccount"], LIVE_ACCOUNT] },
  // support và risk chưa có trong enum Role của hợp đồng: dữ liệu giả để thử điều hướng theo vai trò.
  support: { id: 5, email: "support@demo.vn", full_name: "Võ Chăm Sóc", role: "support" as S["User"]["role"], status: "active" },
  risk: { id: 6, email: "risk@demo.vn", full_name: "Đặng Rủi Ro", role: "risk" as S["User"]["role"], status: "active" },
};
const roleFromEmail = (e: string): Role | null => { const k = e.split("@")[0] as Role; return k in USERS ? k : null; };
const roleFromAuth = (h: string | null): Role | null => { const m = /^Bearer mock\.(\w+)\.\d+$/.exec(h ?? ""); return m && (m[1] as Role) in USERS ? (m[1] as Role) : null; };
let tokenSeq = 0;
const pair = (r: Role): S["TokenPair"] => ({ access_token: `mock.${r}.${++tokenSeq}`, refresh_token: `mockrt.${r}.${tokenSeq}`, token_type: "Bearer", expires_in: 900 });

const ACCT = 1004;
const now = () => new Date().toISOString();
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
let seq = 100;
type Pos = S["Position"] & { open_fee?: string };
type Ord = S["Order"] & { sl?: string; tp?: string };
let ledger: S["LedgerEntry"][] = [], positions: Pos[] = [], orders: Ord[] = [], funding: S["FundingRequest"][] = [];
let inited = false;
/** Tổng tiền ảo đã NHẬN từ quỹ demo (không tính lãi giao dịch). Về 0 khi khởi tạo lại, về số cấp ban đầu khi đặt lại tài khoản. */
let fundReceived = new Decimal(0);
const inst = (s: string) => instrumentOf(s)!;
const price = (s: string, v: number) => v.toFixed(inst(s).price_decimals);
const closeSide = (side: S["Side"], q: Quote) => (side === "buy" ? q.bid : q.ask);
const openSide = (side: S["Side"], q: Quote) => (side === "buy" ? q.ask : q.bid);

function init(sc = scenario()) {
  inited = true; ledger = []; positions = []; orders = []; funding = []; fundReceived = new Decimal(0);
  if (sc === "empty") return;
  fundReceived = new Decimal(sc === "margin_call" ? "2500" : MOCK_INITIAL_GRANT);
  const xq = Number(quote("XAU-USD-26Z").last);
  ledger = [
    { id: 1, transaction_id: 1, kind: "deposit", amount: sc === "margin_call" ? "2500.00" : MOCK_INITIAL_GRANT, description: "Nhận tiền ảo ban đầu", funding_request_id: 1, trade_id: null, created_at: ago(24 * 20) },
    { id: 2, transaction_id: 2, kind: "fee", amount: "-1.50", description: "Phí mở XAU-USD-26Z", funding_request_id: null, trade_id: 1, created_at: ago(5) },
    { id: 3, transaction_id: 3, kind: "pnl_settle", amount: "182.40", description: "Chốt lời CL-USD-27F", funding_request_id: null, trade_id: 2, created_at: ago(24 * 5) },
    { id: 4, transaction_id: 4, kind: "pnl_settle", amount: "-96.10", description: "Cắt lỗ XAG-USD-26Z", funding_request_id: null, trade_id: 4, created_at: ago(24) },
  ];
  const entry = Math.round((xq - (sc === "margin_call" ? 40 : 8)) / 0.05) * 0.05;
  positions = [
    { id: 1, account_id: ACCT, symbol: "XAU-USD-26Z", side: "buy", qty: "0.50", entry_price: price("XAU-USD-26Z", entry), margin_used: D(0.5).mul(100).mul(entry).mul(0.01).toFixed(2), sl: price("XAU-USD-26Z", entry - 60), tp: price("XAU-USD-26Z", entry + 80), status: "open", opened_at: ago(5), closed_at: null, close_reason: null, open_fee: "1.50" },
    { id: 3, account_id: ACCT, symbol: "CL-USD-27F", side: "buy", qty: "1.00", entry_price: "78.10", margin_used: "1562.00", status: "closed", opened_at: ago(24 * 9), closed_at: ago(24 * 5), close_reason: "tp", realized_pnl: "182.40" },
    { id: 4, account_id: ACCT, symbol: "XAG-USD-26Z", side: "buy", qty: "0.20", entry_price: "42.640", margin_used: "426.40", status: "closed", opened_at: ago(24 * 4), closed_at: ago(24), close_reason: "sl", realized_pnl: "-96.10" },
    { id: 5, account_id: ACCT, symbol: "BTC-USD-261225", side: "sell", qty: "0.10", entry_price: "44800.0", margin_used: "448.00", status: "closed", opened_at: ago(30), closed_at: ago(26), close_reason: "stop_out", realized_pnl: "-430.00" },
  ];
  orders = [
    { id: 1, account_id: ACCT, symbol: "XAU-USD-26Z", side: "buy", type: "market", qty: "0.50", price: positions[0]!.entry_price, status: "filled", created_at: ago(5) },
    { id: 2, account_id: ACCT, symbol: "XAU-USD-26Z", side: "buy", type: "limit", qty: "0.20", price: price("XAU-USD-26Z", Math.round((xq - 30) / 0.05) * 0.05), status: "pending", created_at: ago(2) },
    { id: 3, account_id: ACCT, symbol: "BTC-USD-261225", side: "buy", type: "market", qty: "5.00", status: "rejected", reject_reason: "insufficient_margin", created_at: ago(24) },
  ];
  funding = [{ id: 1, user_id: 4, user_name: "Phạm Khách Hàng", account_id: ACCT, kind: "deposit", amount: sc === "margin_call" ? "2500.00" : MOCK_INITIAL_GRANT, currency: "USD", status: "completed", requested_at: ago(24 * 20), decided_by: 2, decided_by_name: "Trần Quản Lý", decided_at: ago(24 * 20 - 1), reject_reason: null, ledger_transaction_id: 1 }];
}

/** Mẫu cố định: hôm nay 14 và hôm qua 13 theo số liệu người dùng cung cấp; tuần trước và chuỗi 30 ngày là DỮ LIỆU MẪU. */
const SENTIMENT_SAMPLE = (() => {
  const vals = [38, 36, 33, 35, 31, 29, 27, 26, 28, 30, 27, 25, 24, 22, 23, 21, 24, 26, 25, 23, 22, 20, 19, 21, 18, 17, 16, 15, 13, 14]; // cũ trước, mới sau; hôm nay 14, hôm qua 13
  const cls = (v: number) => (v < 25 ? ["Extreme Fear", "Cực kỳ sợ hãi"] : ["Fear", "Sợ hãi"]) as [string, string];
  const history = vals.map((value, k) => ({ time: new Date(Date.UTC(2026, 11, 21 - (vals.length - 1 - k))).toISOString(), value, classification: cls(value)[0], classification_vi: cls(value)[1] })).reverse();
  return { value: 14, classification: "Extreme Fear", classification_vi: "Cực kỳ sợ hãi", as_of: history[0]!.time, history, source: "alternative.me (Crypto Fear & Greed Index): chỉ số của thị trường crypto, một giá trị cho cả thị trường", scope: "crypto", stale: false, is_sample: true };
})();
/** Giống backend thật: danh sách hợp đồng kèm giá, thay đổi/cao/thấp/khối lượng 24h, giá đánh dấu và dải giá (±5%). Mọi số là dữ liệu mẫu. */
function withTicker(i: S["Instrument"]): S["Instrument"] & Record<string, unknown> {
  const dp = i.price_decimals ?? 2, tick = Number(i.tick_size), q = quote(i.symbol), cs = makeCandles(i.symbol, "1h", null, 24), last = D(q.last), open = D(cs[0]?.open ?? q.last);
  const mid = D(q.bid).plus(q.ask).div(2), hi = cs.reduce((a, c) => Decimal.max(a, c.high), last), lo = cs.reduce((a, c) => Decimal.min(a, c.low), last);
  const round = (v: Decimal, f: "ceil" | "floor") => v.div(tick)[f]().mul(tick).toFixed(dp);
  return { ...i, category: i.kind === "dated" ? "dated" : i.grp === "crypto" ? ((i.underlying === "BTC-USD" || i.underlying === "ETH-USD") ? "major" : "alt") : "commodity", price: q.last, bid: q.bid, ask: q.ask,
    change_24h: open.isZero() ? null : last.minus(open).div(open).mul(100).toFixed(2), high_24h: hi.toFixed(dp), low_24h: lo.toFixed(dp), volume_24h: cs.reduce((a, c) => a.plus(c.volume), D(0)).toFixed(2),
    mark_price: mid.toFixed(dp), price_band_min: round(mid.mul(1 - PRICE_BAND), "ceil"), price_band_max: round(mid.mul(1 + PRICE_BAND), "floor"), price_ts: q.ts, price_stale: q.stale };
}
const fundStatus = () => ({ received_total: fundReceived.toFixed(2), limit: DEMO_FUND_LIMIT, remaining: Decimal.max(new Decimal(DEMO_FUND_LIMIT).minus(fundReceived), 0).toFixed(2) });
const gross = (p: S["Position"], px: Decimal) => px.minus(p.entry_price).mul(p.qty).mul(inst(p.symbol).contract_size).mul(p.side === "buy" ? 1 : -1);
const withMark = (p: S["Position"]): S["Position"] => {
  if (p.status !== "open") return p;
  const mk = D(closeSide(p.side, quote(p.symbol)));
  return { ...p, mark_price: mk.toFixed(inst(p.symbol).price_decimals), unrealized_pnl: gross(p, mk).toFixed(2) };
};
const pub = ({ open_fee: _f, ...p }: Pos) => p as S["Position"];
const pubOrder = ({ sl: _s, tp: _t, ...o }: Ord) => o as S["Order"];
const post = (kind: S["LedgerEntry"]["kind"], amount: Decimal, description: string, extra: Partial<S["LedgerEntry"]> = {}) => { ledger.push({ id: ++seq, transaction_id: seq, kind, amount: amount.toFixed(2), description, funding_request_id: null, trade_id: null, created_at: now(), ...extra }); };

function closePos(p: Pos, px: Decimal, reason: NonNullable<S["Position"]["close_reason"]>) {
  const i = inst(p.symbol), g = gross(p, px), cfee = D(p.qty).mul(i.commission_per_lot ?? 0);
  Object.assign(p, { status: "closed", closed_at: now(), close_reason: reason, realized_pnl: g.minus(p.open_fee ?? 0).minus(cfee).toFixed(2), mark_price: px.toFixed(i.price_decimals) });
  post("pnl_settle", g, `${reason === "manual" ? "Đóng" : reason.toUpperCase()} ${p.symbol}`, { trade_id: ++seq });
  if (cfee.gt(0)) post("fee", cfee.neg(), `Phí đóng ${p.symbol}`, { trade_id: seq });
}
function fill(o: Ord, px: Decimal) {
  const i = inst(o.symbol), margin = D(o.qty).mul(i.contract_size).mul(px).mul(i.margin_rate), fee = D(o.qty).mul(i.commission_per_lot ?? 0);
  Object.assign(o, { status: "filled", price: px.toFixed(i.price_decimals) });
  positions.push({ id: ++seq, account_id: ACCT, symbol: o.symbol, side: o.side, qty: o.qty, entry_price: px.toFixed(i.price_decimals), margin_used: margin.toFixed(2), sl: o.sl, tp: o.tp, status: "open", opened_at: now(), closed_at: null, close_reason: null, open_fee: fee.toFixed(2) });
  post("fee", fee.neg(), `Phí mở ${o.symbol}`, { trade_id: seq });
}
/** Khớp lệnh chờ và kích hoạt SL/TP theo giá hiện tại (thay cho worker của backend thật). */
function sweep() {
  for (const o of orders.filter((x) => x.status === "pending")) {
    const q = quote(o.symbol); if (q.stale) continue;
    const ask = D(q.ask), bid = D(q.bid), px = D(o.price!), i = inst(o.symbol);
    const hit = o.type === "limit" ? (o.side === "buy" ? ask.lte(px) : bid.gte(px)) : (o.side === "buy" ? ask.gte(px) : bid.lte(px));
    if (hit && freeMargin().gte(D(o.qty).mul(i.contract_size).mul(px).mul(i.margin_rate))) fill(o, px);
  }
  for (const p of positions.filter((x) => x.status === "open")) {
    const q = quote(p.symbol); if (q.stale) continue;
    const mk = D(closeSide(p.side, q));
    const sl = p.sl ? (p.side === "buy" ? mk.lte(p.sl) : mk.gte(p.sl)) : false, tp = p.tp ? (p.side === "buy" ? mk.gte(p.tp) : mk.lte(p.tp)) : false;
    if (sl || tp) closePos(p, mk, sl ? "sl" : "tp");
  }
}

function summary(): S["AccountSummary"] {
  const balance = ledger.reduce((a, e) => a.plus(e.amount), D(0));
  const open = positions.filter((p) => p.status === "open").map(withMark);
  const unreal = open.reduce((a, p) => a.plus(p.unrealized_pnl ?? 0), D(0)), used = open.reduce((a, p) => a.plus(p.margin_used), D(0));
  const equity = balance.plus(unreal), level = used.gt(0) ? equity.div(used).mul(100) : null;
  const status: S["AccountSummary"]["status"] = level !== null && level.lte(100) ? "margin_call" : "active";
  return { account_id: ACCT, currency: "USD", balance: balance.toFixed(2), unrealized_pnl: unreal.toFixed(2), equity: equity.toFixed(2), margin_used: used.toFixed(2), free_margin: equity.minus(used).toFixed(2), margin_level: level?.toFixed(2) ?? null, margin_call_level: "100", stop_out_level: "50", prices_complete: true, status };
}
const freeMargin = () => D(summary().free_margin);

const idem = new Map<string, { body: string; res: unknown }>();
const isMultiple = (v: Decimal, step: Decimal) => step.gt(0) && v.mod(step).isZero();
/** Dải giá cho phép quanh giá đánh dấu (mid): ±5%. Ngoài dải bị từ chối bằng invalid_price_band (mã chưa có trong hợp đồng). */
export const PRICE_BAND = 0.05;

function placeOrder(body: Record<string, unknown>, key: string): Response {
  const i = instrumentOf(String(body.symbol));
  if (!i) return prob(422, "Không có hợp đồng", "instrument_not_found");
  const sc = scenario(), side = body.side as S["Side"], type = String(body.type) as S["Order"]["type"], qty = D(String(body.qty ?? "0"));
  if (i.status !== "active" || (sc === "halted" && i.symbol.endsWith("27H"))) return prob(422, "Hợp đồng tạm ngừng", "instrument_not_active");
  if (qty.lte(0) || qty.lt(i.min_qty!) || qty.gt(i.max_qty!) || !isMultiple(qty, D(i.qty_step!))) return prob(422, "Khối lượng không hợp lệ", "invalid_qty", `Bước ${i.qty_step}, từ ${i.min_qty} đến ${i.max_qty}.`);
  const q = quote(i.symbol);
  let px: Decimal;
  if (type === "market") {
    if (q.stale) return prob(422, "Giá cũ", "price_unavailable", "Không có giá mới.");
    px = D(openSide(side, q));
  } else {
    px = D(String(body.price ?? "0"));
    if (px.lte(0)) return prob(422, "Thiếu giá", "validation_error", undefined, [{ field: "price", message: "Lệnh chờ cần giá lớn hơn 0" }]);
    if (!isMultiple(px, D(i.tick_size))) return prob(422, "Sai bước giá", "invalid_price_tick", `Bước giá ${i.tick_size}.`);
    const mid = D(q.last);
    if (px.gt(mid.mul(1 + PRICE_BAND)) || px.lt(mid.mul(1 - PRICE_BAND))) return prob(422, "Giá ngoài dải cho phép", "invalid_price_band", `Dải từ ${mid.mul(1 - PRICE_BAND).toFixed(i.price_decimals)} đến ${mid.mul(1 + PRICE_BAND).toFixed(i.price_decimals)}.`);
  }
  const sl = body.sl ? D(String(body.sl)) : null, tp = body.tp ? D(String(body.tp)) : null;
  if ((sl && (side === "buy" ? sl.gte(px) : sl.lte(px))) || (tp && (side === "buy" ? tp.lte(px) : tp.gte(px)))) return prob(422, "SL/TP không hợp lệ", "invalid_sl_tp", "SL phải ở phía lỗ và TP ở phía lãi so với giá vào.");
  const o: Ord = { id: ++seq, account_id: ACCT, symbol: i.symbol, side, type, qty: qty.toString(), price: type === "market" ? undefined : px.toString(), status: "pending", created_at: now(), sl: sl?.toString(), tp: tp?.toString() };
  if (type === "market") {
    const margin = qty.mul(i.contract_size).mul(px).mul(i.margin_rate), fee = qty.mul(i.commission_per_lot ?? 0), free = freeMargin();
    if (free.lt(margin.plus(fee))) {
      Object.assign(o, { status: "rejected", reject_reason: "insufficient_margin" }); orders.push(o);
      return prob(422, "Không đủ ký quỹ", "insufficient_margin", `cần ${margin.plus(fee).toFixed(2)}, khả dụng ${free.toFixed(2)}.`);
    }
    fill(o, px);
  }
  orders.push(o);
  idem.set(key, { body: JSON.stringify(body), res: pubOrder(o) });
  return json(201, pubOrder(o));
}

export async function mockFetch(input: Request): Promise<Response> {
  await new Promise((r) => setTimeout(r, 80 + Math.random() * 120));
  if (!inited) init();
  const url = new URL(input.url, "http://localhost");
  const path = url.pathname.replace(/^\/v1/, ""), q = url.searchParams, m = input.method;
  const body = m === "GET" || m === "HEAD" ? null : (await input.clone().json().catch(() => null)) as Record<string, unknown> | null;
  const sc = scenario();

  if (path === "/health") return json(200, { status: "ok", version: "mock" });
  if (path === "/auth/login" && m === "POST" && String(body?.email ?? "").startsWith("mfa@") && String(body?.password ?? "").length >= 8) return json(200, { mfa_required: true, mfa_token: "mock-mfa-token-0123456789" });
  if (path === "/auth/login/2fa" && m === "POST") return body?.code === "123456" ? json(200, pair("client")) : prob(401, "Mã không đúng", "invalid_code");
  if (path === "/auth/forgot" && m === "POST") return json(204, null);
  if (path === "/auth/reset" && m === "POST") return body?.token === "good-token-0123456789abc" ? json(204, null) : prob(422, "Liên kết không hợp lệ", "invalid_token");
  if (path === "/auth/verify-email" && m === "POST") return body?.token === "good-token-0123456789abc" ? json(204, null) : prob(422, "Liên kết không hợp lệ", "invalid_token");
  if (path === "/me/security" && m === "GET") return json(200, sec);
  if (path === "/me/2fa/setup" && m === "POST") return json(200, { secret: "JBSWY3DPEHPK3PXP", otpauth_url: "otpauth://totp/VietTrading:client@demo.vn?secret=JBSWY3DPEHPK3PXP&issuer=VietTrading" });
  if (path === "/me/2fa/enable" && m === "POST") {
    if (body?.code !== "123456") return prob(422, "Mã không đúng", "invalid_code");
    sec = { ...sec, two_factor: true, recovery_codes_left: 8 };
    return json(200, { recovery_codes: ["a1b2-c3d4", "e5f6-0718", "2938-4756", "1111-2222", "3333-4444", "5555-6666", "7777-8888", "9999-0000"] });
  }
  if (path === "/me/2fa/disable" && m === "POST") { if (body?.code !== "123456") return prob(422, "Mã không đúng", "invalid_code"); sec = { ...sec, two_factor: false, recovery_codes_left: 0 }; return json(204, null); }
  if (path === "/me/email/verify-request" && m === "POST") return json(204, null);
  if (path === "/me/email" && m === "POST") return body?.password === "sai-mat-khau" ? prob(422, "Mật khẩu không đúng", "invalid_current_password") : json(204, null);
  if (path === "/me/delete" && m === "POST") return body?.password === "co-vi-the-mo" ? prob(409, "Tài khoản chưa trống", "account_not_empty") : json(204, null);
  if (path === "/auth/login" && m === "POST") {
    const email = String(body?.email ?? ""), pw = String(body?.password ?? ""), r = roleFromEmail(email);
    if (sc === "rate_limited") return prob(429, "Quá nhiều lần thử", "rate_limited");
    if (pw.length < 8) return prob(422, "Dữ liệu không hợp lệ", "validation_error", undefined, [{ field: "password", message: "Mật khẩu tối thiểu 8 ký tự" }]);
    if (!r || pw === "wrongpass1") return prob(401, "Sai email hoặc mật khẩu", "invalid_credentials");
    return json(200, pair(r));
  }
  const rf = /^\/referral\/([A-Za-z0-9]+)$/.exec(path);
  if (rf && m === "GET") { const n = referralName(rf[1]!); return n ? json(200, { valid: true, ib_name: n }) : prob(404, "Mã giới thiệu không đúng", "not_found"); }
  if (path === "/auth/providers" && m === "GET") return json(200, { google: false, registration: true });
  if (path === "/auth/register" && m === "POST") {
    const email = String(body?.email ?? "").trim().toLowerCase(), pw = String(body?.password ?? "");
    if (roleFromEmail(email)) return prob(409, "Email đã được dùng", "email_exists");
    if (pw.length < 10) return prob(422, "Dữ liệu không hợp lệ", "validation_error", undefined, [{ field: "password", message: "Mật khẩu tối thiểu 10 ký tự" }]);
    if (body?.referral_code && !/^(DEMO2K7P|NHANH8QX|THU9MKWA|CUONG12Z|HAIAU13T)$/.test(String(body.referral_code).toUpperCase())) return prob(422, "Dữ liệu không hợp lệ", "validation_error", undefined, [{ field: "referral_code", message: "Mã giới thiệu không đúng" }]);
    if (body?.accept_terms !== true) return prob(422, "Dữ liệu không hợp lệ", "validation_error", undefined, [{ field: "accept_terms", message: "Vui lòng đồng ý điều khoản" }]);
    return json(201, pair("client"));
  }
  if (path === "/auth/refresh" && m === "POST") {
    const mt = /^mockrt\.(\w+)\.\d+$/.exec(String(body?.refresh_token ?? ""));
    return mt && (mt[1] as Role) in USERS ? json(200, pair(mt[1] as Role)) : prob(401, "Phiên không hợp lệ", "invalid_refresh_token");
  }
  const who = roleFromAuth(input.headers.get("authorization"));
  if (!who) return prob(401, "Chưa đăng nhập", "not_authenticated");
  const role = who === "client2" ? "client" : who; // client2 cùng quyền khách hàng
  if (path !== "/auth/logout" && localStorage.getItem("mock-expire") === "1") { localStorage.removeItem("mock-expire"); return prob(401, "Token hết hạn", "token_expired"); }
  if (path === "/auth/logout" && m === "POST") return json(204, null);
  if (path === "/me" && m === "PATCH") {
    const n = typeof body?.full_name === "string" ? body.full_name.trim() : undefined, ph = typeof body?.phone === "string" ? body.phone.trim() : undefined;
    if ((n !== undefined && n.length < 2) || (ph && !/^\+?[0-9 .()-]{7,20}$/.test(ph))) return json(422, { type: "about:blank", title: "Dữ liệu không hợp lệ", status: 422, code: "validation_error", detail: "Số điện thoại không hợp lệ.", errors: [{ field: ph ? "phone" : "full_name", message: "Không hợp lệ" }] });
    USERS[who] = { ...USERS[who], ...(n !== undefined ? { full_name: n } : {}), ...(ph !== undefined ? { phone: ph || null } : {}) };
    return json(200, USERS[who]);
  }
  if (path === "/me/password" && m === "POST") return body?.current_password === "matkhau123" ? json(204, null) : prob(422, "Mật khẩu hiện tại không đúng", "invalid_current_password", "Mật khẩu hiện tại không đúng.");
  if (path === "/me/sessions/revoke-others" && m === "POST") return json(200, { revoked: 1 });
  if (path === "/me") return json(200, USERS[who]);
  if (path === "/news" && m === "GET") {
    const now = Date.now(), at = (h: number) => new Date(now + h * 3_600_000).toISOString();
    const all = [
      { id: 1, kind: "headline", source: "fed", title: "Federal Reserve issues FOMC statement", url: "https://www.federalreserve.gov/", published_at: at(-3) },
      { id: 2, kind: "headline", source: "ecb", title: "ECB monetary policy decisions", url: "https://www.ecb.europa.eu/", published_at: at(-6) },
      { id: 3, kind: "event", source: "calendar", title: "CPI m/m", country: "USD", impact: "High", forecast: "0.3%", previous: "0.2%", published_at: at(5) },
      { id: 4, kind: "event", source: "calendar", title: "GDP q/q", country: "EUR", impact: "Low", published_at: at(2) },
    ];
    const items = q.get("upcoming") === "true" ? all.filter((x) => x.kind === "event").sort((a, b) => a.published_at.localeCompare(b.published_at)) : q.get("kind") ? all.filter((x) => x.kind === q.get("kind")) : all;
    return json(200, { page: 1, page_size: 30, total: items.length, items });
  }
  if (sc === "error" && path !== "/instruments") return prob(503, "Hệ thống bận", "dependency_unavailable", "Mô phỏng lỗi 503");
  if (sc === "forbidden" && path !== "/instruments" && path !== "/candles") return prob(403, "Không đủ quyền", "forbidden_scope", "Bạn không có quyền với dữ liệu này.");
  {
    // Khu nhân viên (CRM): khách hàng, cây IB, hoa hồng, hàng đợi nạp/rút, báo cáo. Duyệt yêu cầu của khách demo thì ghi vào sổ của tài khoản 1004.
    if (!inited) init();
    const org = handleOrg(path, m, body, { role, me: USERS[who].id!, json, prob }); if (org) return org;
    const pipe = handlePipeline(path, m, body, { role, me: USERS[who].id!, json, prob }); if (pipe) return pipe;
    const partner = handlePartner(path, m, body, { role, me: USERS[who].id!, json, prob }); if (partner) return partner;
    const commission = handleCommission(path, m, q, body, { role, me: USERS[who].id!, json, prob }); if (commission) return commission;
    const products = handleProducts(path, m, body, { role, me: USERS[who].id!, json, prob }); if (products) return products;
    const support = handleSupport(path, m, q, body, { role, me: USERS[who].id!, json, prob }); if (support) return support;
    const outbox = handleOutbox(path, m, { role, json, prob }); if (outbox) return outbox;
    const finance = handleFinance(path, m, q, body, { role, me: USERS[who].id!, json, prob }); if (finance) return finance;
    const crm = handleCrm(path, m, q, body, {
      role, me: USERS[who].id!, json, prob, page, clientFunding: () => funding,
      onClientDecision: (fr) => { if (fr.user_id === USERS.client.id && fr.status === "completed") post(fr.kind, D(fr.amount).mul(fr.kind === "deposit" ? 1 : -1), `${fr.kind === "deposit" ? "Nạp" : "Rút"} #${fr.id} (đã duyệt)`, { funding_request_id: fr.id }); },
    });
    if (crm) return crm;
  }

  if (path === "/instruments") return json(200, INSTRUMENTS.map(({ seed: _s, volUsd: _v, ...i }) => withTicker(sc === "halted" && i.symbol.endsWith("27H") ? { ...i, status: "halted" } : i)));
  if (path === "/candles") {
    const sym = q.get("symbol") ?? "", tf = q.get("timeframe") as S["Timeframe"], before = q.get("before");
    if (!instrumentOf(sym)) return prob(404, "Không có hợp đồng", "instrument_not_found");
    return json(200, makeCandles(sym, tf, before ? Math.floor(Date.parse(before) / 1000) : null, Math.min(1000, Number(q.get("limit") ?? 300))));
  }
  if (path === "/market/orderbook") { const s = q.get("symbol") ?? ""; return instrumentOf(s) ? json(200, makeOrderBook(s, Math.min(50, Number(q.get("depth") ?? 10)))) : prob(404, "Không có hợp đồng", "instrument_not_found"); }
  if (path === "/market/trades") { const s = q.get("symbol") ?? ""; return instrumentOf(s) ? json(200, makeTrades(s, Math.min(100, Number(q.get("limit") ?? 50)))) : prob(404, "Không có hợp đồng", "instrument_not_found"); }

  const acctId = Number(q.get("account_id") ?? body?.account_id), isLive = who === "client2" && acctId === LIVE_ACCT && m === "GET"; // Live chỉ đọc trong mock
  const acctGuard = () => ((acctId !== ACCT && !isLive) || role !== "client" ? prob(403, "Không đủ quyền", "forbidden_role", "Chỉ khách hàng xem được tài khoản giao dịch của mình.") : null);
  const needKey = () => (input.headers.get("idempotency-key") ? null : prob(422, "Thiếu Idempotency-Key", "idempotency_key_required"));
  sweep();
  const pay = handlePayments(path, m, q, body, input.headers.get("idempotency-key"), who); if (pay) return pay;
  if (isLive && m === "GET") { // tài khoản Live: chỉ có sổ nạp tiền, chưa có vị thế hay lệnh
    if (path === "/ledger/balance") return json(200, liveSummary());
    if (path === "/ledger/entries") return json(200, page(liveEntries(), q));
    if (path === "/positions") return json(200, []);
    if (path === "/orders") return json(200, page([], q));
  }
  if (path === "/ledger/balance") return acctGuard() ?? json(200, summary());
  if (path === "/ledger/entries") return acctGuard() ?? json(200, page([...ledger].reverse(), q));
  if (path === "/positions" && m === "GET") { const g = acctGuard(); if (g) return g; const st = q.get("status"); return json(200, positions.filter((p) => !st || p.status === st).map(withMark).map(pub).reverse()); }
  const close = /^\/positions\/(\d+)\/close$/.exec(path);
  if (close && m === "POST") {
    if (role !== "client") return prob(403, "Không đủ quyền", "forbidden_role");
    const nk = needKey(); if (nk) return nk;
    const p = positions.find((x) => x.id === Number(close[1]));
    if (!p) return prob(404, "Không tìm thấy vị thế", "position_closed");
    if (p.status === "closed") return prob(409, "Vị thế đã đóng", "position_closed");
    const qt = quote(p.symbol); if (qt.stale) return prob(422, "Giá cũ", "price_unavailable");
    closePos(p, D(closeSide(p.side, qt)), "manual");
    return json(200, pub(p));
  }
  if (path === "/orders" && m === "GET") return acctGuard() ?? json(200, page([...orders].reverse().map(pubOrder), q));
  if (path === "/orders" && m === "POST") {
    const g = acctGuard(); if (g) return g;
    const nk = needKey(); if (nk) return nk;
    const key = input.headers.get("idempotency-key")!, seen = idem.get(key), raw = JSON.stringify(body);
    if (seen) return seen.body === raw ? json(200, seen.res, { "Idempotent-Replayed": "true" }) : prob(422, "Khoá đã dùng cho nội dung khác", "idempotency_key_reuse");
    return placeOrder(body ?? {}, key);
  }
  const cancel = /^\/orders\/(\d+)\/cancel$/.exec(path);
  if (cancel && m === "POST") {
    const nk = needKey(); if (nk) return nk;
    const o = orders.find((x) => x.id === Number(cancel[1]));
    if (!o || role !== "client") return prob(404, "Không tìm thấy lệnh", "order_not_found");
    if (o.status !== "pending") return prob(409, "Lệnh không hủy được", "order_not_cancellable");
    o.status = "cancelled"; return json(200, pubOrder(o));
  }
  if (path === "/demo/open-account" && m === "POST") return json(200, { id: 1004, currency: "USD", leverage: 100, status: "active", mode: "demo" });
  if (path === "/demo/fund-account" && m === "POST") {
    const g = acctGuard(); if (g) return g;
    const nk = needKey(); if (nk) return nk;
    const key = input.headers.get("idempotency-key")!, seen = idem.get(key); if (seen) return json(200, seen.res, { "Idempotent-Replayed": "true" });
    const grant = grantAmount(fundReceived);
    if (grant.lte(0)) return prob(422, "Đã chạm hạn mức tiền ảo", "demo_fund_limit_reached", "Tổng tiền ảo đã nhận đã đạt hạn mức.");
    fundReceived = fundReceived.plus(grant);
    post("deposit", grant, "Nhận tiền ảo (quỹ demo)");
    const res = { account_id: ACCT, amount: grant.toFixed(2), currency: "USD", ...fundStatus() };
    idem.set(key, { body: JSON.stringify(body), res }); return json(201, res);
  }
  if (path === "/demo/reset-account" && m === "POST") {
    const g = acctGuard(); if (g) return g;
    const nk = needKey(); if (nk) return nk;
    init("empty"); fundReceived = new Decimal(MOCK_INITIAL_GRANT); post("deposit", D(MOCK_INITIAL_GRANT), "Cấp lại số dư demo ban đầu");
    return json(200, { account_id: ACCT, amount: MOCK_INITIAL_GRANT, currency: "USD", ...fundStatus() });
  }
  if (path === "/analysis/scenario" && m === "GET") {
    // Kịch bản mẫu dựng quanh giá giả hiện tại (mọi mốc là bội của tick). Chỉ dùng ở chế độ dữ liệu giả.
    const sym = q.get("symbol") ?? "", tf = (q.get("timeframe") ?? "5m") as keyof typeof TF_SEC, ins = instrumentOf(sym);
    if (!ins) return prob(404, "Không có hợp đồng", "not_found", "Không có hợp đồng này.");
    const tick = Number(ins.tick_size) || 0.01, dp = ins.price_decimals ?? 2, p0 = livePrice(sym), at = (k: number) => (Math.round((p0 * (1 + k)) / tick) * tick).toFixed(dp);
    const step = TF_SEC[tf], asOf = Math.floor(Date.now() / 1000 / step) * step - step;
    return json(200, makeScenario({
      status: "armed", symbol: sym, timeframe: tf, as_of: asOf, context: "Kháng cự pivot đã xác nhận; EMA20 trên EMA50 (dữ liệu mẫu).", reason: "Chưa nến nào đóng trên mốc kích hoạt (dữ liệu mẫu).",
      evidence: [{ name: "Giá đóng cửa", value: at(0) }, { name: "EMA20", value: at(-0.002) }, { name: "EMA50", value: at(-0.004), note: "50 nến" }],
      levels: { zone_low: at(0.001), zone_high: at(0.002), trigger: at(0.002), invalidation: at(-0.002), targets: [at(0.006), at(0.01)] },
      path: [{ time: asOf, price: at(0), label: "Giá đóng cửa" }, { time: asOf + 3 * step, price: at(0.002), label: "Kích hoạt, thời gian ước lượng" }, { time: asOf + 6 * step, price: at(0.006), label: "Mục tiêu 1, thời gian ước lượng" }],
      idea: { side: "buy", entry_low: at(0.001), entry_high: at(0.002), stop: at(-0.002), targets: [at(0.006), at(0.01)], rr: "1.80", fee_assumption: "Đã trừ phí 0.05% mỗi chiều trên giá trị danh nghĩa, chưa tính trượt giá và funding" },
    }));
  }
  if (path === "/market/sentiment" && m === "GET") return json(200, SENTIMENT_SAMPLE);
  if (path === "/demo/fund-status" && m === "GET") { const g = acctGuard(); return g ?? json(200, fundStatus()); }
  if (path === "/funding-requests" && m === "GET") { let l = role === "client" ? funding.slice() : []; const st = q.get("status"); if (st) l = l.filter((f) => f.status === st); return json(200, page(l.reverse(), q)); }
  if (path === "/funding-requests" && m === "POST") {
    const g = acctGuard(); if (g) return g;
    const nk = needKey(); if (nk) return nk;
    const a = D(String(body?.amount ?? "0"));
    if (a.lte(0)) return prob(422, "Số tiền không hợp lệ", "validation_error", undefined, [{ field: "amount", message: "Phải lớn hơn 0" }]);
    if (body?.kind === "withdrawal" && a.gt(summary().free_margin)) return prob(422, "Số dư không đủ", "insufficient_balance", `khả dụng ${summary().free_margin}`);
    const f: S["FundingRequest"] = { id: ++seq, user_id: USERS.client.id, user_name: USERS.client.full_name, account_id: ACCT, kind: body?.kind as "deposit", amount: a.toFixed(2), currency: "USD", status: "pending", requested_at: now(), decided_by: null, decided_by_name: null, decided_at: null, reject_reason: null, ledger_transaction_id: null };
    funding.push(f); return json(201, f);
  }
  return prob(404, "Endpoint chưa có trong dữ liệu giả", "not_found", `${m} ${path}`);
}
