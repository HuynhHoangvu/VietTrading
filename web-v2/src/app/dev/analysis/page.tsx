"use client";
// Trang thử panel phân tích (chưa gắn vào terminal). /dev/analysis: dữ liệu giả (NEXT_PUBLIC_API_MOCK=1) dùng kịch bản mẫu dựng quanh nến giả;
// không mock thì gọi GET /v1/analysis/scenario thật (cần đăng nhập). Không đặt lệnh: ô "phiếu lệnh" bên dưới chỉ nhận giá trị được điền.
import { useEffect, useMemo, useState } from "react";
import { AnalysisDock, type ScenarioOverlay, type TicketFill } from "@/features/analysis";
import type { ScenarioFetcher } from "@/features/analysis/fetcher";
import { makeScenario } from "@/features/analysis/fixtures";
import { Button } from "@/components/ui/button";
import { useInstruments } from "@/lib/api/hooks";
import { api, unwrap } from "@/lib/api/client";
import { TIMEFRAMES, type Timeframe } from "@/lib/charts/candles";
import { MOCK_ENABLED } from "@/lib/config";
import { bootstrap, login, useSession } from "@/lib/auth/session";
import { DevChart } from "./dev-chart";

type Status = Parameters<typeof makeScenario>[0]["status"];
const STATUSES: Status[] = ["waiting", "armed", "triggered", "invalidated", "expired", "insufficient_data", "stale_feed"];

/** Kịch bản mẫu của trang dev (KHÔNG phải engine): mốc dựng quanh giá đóng cửa cuối của nến giả, làm tròn theo tick. */
function mockFetcher(status: Status, bias: "up" | "down", tick: string): ScenarioFetcher {
  return async (symbol, timeframe) => {
    const w = window as unknown as { __scenarioCalls?: number }; w.__scenarioCalls = (w.__scenarioCalls ?? 0) + 1; // Playwright đếm số lần gọi
    const cs = await unwrap(api.GET("/candles", { params: { query: { symbol, timeframe, limit: 100 } } })), c = Number(cs.at(-1)?.close ?? 0), t0 = cs.at(-1)?.time ?? 0;
    const tk = Number(tick) || 0.01, dp = (tick.split(".")[1] ?? "").length, r = (x: number) => (Math.round(x / tk) * tk).toFixed(dp), up = bias === "up", k = up ? 1 : -1;
    const step = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 }[timeframe];
    const trigger = r(c * (1 + 0.002 * k)), edge = r(c * (1 - 0.0005 * k)), inv = r(c * (1 - 0.006 * k)), t1 = r(c * (1 + 0.007 * k)), t2 = r(c * (1 + 0.012 * k));
    return makeScenario({
      status, bias, symbol, timeframe, as_of: t0, context: `Mẫu dựng quanh giá đóng cửa ${r(c)} (dữ liệu giả của trang dev, không phải engine).`, reason: status === "waiting" ? `Chưa nến nào đóng ${up ? "trên" : "dưới"} ${trigger}.` : `Trạng thái mẫu ${status}.`,
      evidence: [{ name: "Giá đóng cửa", value: r(c) }, { name: "Dữ liệu", value: "giả (trang dev)" }],
      levels: { zone_low: up ? edge : trigger, zone_high: up ? trigger : edge, trigger, invalidation: inv, targets: [t1, t2] },
      path: [{ time: t0, price: r(c), label: "Giá đóng cửa" }, { time: t0 + 3 * step, price: trigger, label: "Kích hoạt, thời gian ước lượng" }, { time: t0 + 8 * step, price: t1, label: "Mục tiêu 1, thời gian ước lượng" }],
      idea: status === "armed" || status === "triggered" ? { side: up ? "buy" : "sell", entry_low: up ? edge : trigger, entry_high: up ? trigger : edge, stop: inv, targets: [t1, t2], rr: "1.5", fee_assumption: "Đã trừ phí 0.05% mỗi chiều trên giá trị danh nghĩa, chưa tính trượt giá và funding" } : null,
    });
  };
}

function LoginBox() {
  const [email, setEmail] = useState(MOCK_ENABLED ? "client@demo.vn" : ""), [pw, setPw] = useState(MOCK_ENABLED ? "matkhau123" : ""), [err, setErr] = useState("");
  return (
    <form className="m-3 flex flex-wrap items-end gap-2 text-xs" onSubmit={(e) => { e.preventDefault(); login(email, pw).catch((x) => setErr(String(x?.message ?? x))); }}>
      <label className="grid gap-1">Email<input id="dev-email" className="min-h-9 rounded-sm border border-line bg-bg px-2" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="grid gap-1">Mật khẩu<input id="dev-pw" type="password" className="min-h-9 rounded-sm border border-line bg-bg px-2" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
      <Button type="submit" size="sm">Đăng nhập</Button>{err && <span role="alert" className="text-down">{err}</span>}
    </form>
  );
}

export default function Page() {
  const s = useSession(); useEffect(() => { void bootstrap(); }, []);
  if (s.status !== "authenticated") return <main className="p-3 text-sm">{s.status === "loading" ? "Đang tải..." : <><p>Trang thử, cần đăng nhập ({MOCK_ENABLED ? "dữ liệu giả" : "backend thật"}).</p><LoginBox /></>}</main>;
  return <Inner />;
}

function Inner() {
  const [symbol, setSymbol] = useState("BTC-USDT"), [tf, setTf] = useState<Timeframe>("5m"), [status, setStatus] = useState<Status>("armed"), [bias, setBias] = useState<"up" | "down">("up");
  const [overlay, setOverlay] = useState<ScenarioOverlay | null>(null), [close, setClose] = useState<string | null>(null), [override, setOverride] = useState(""), [filled, setFilled] = useState<TicketFill | null>(null);
  const ins = useInstruments(), list = useMemo(() => ins.data ?? [], [ins.data]), one = list.find((i) => i.symbol === symbol), tick = one?.tick_size ?? "0.1";
  useEffect(() => { if (list.length && !list.some((i) => i.symbol === symbol)) setSymbol(list[0]!.symbol); }, [list, symbol]);
  const fetcher = useMemo(() => (MOCK_ENABLED ? mockFetcher(status, bias, tick) : undefined), [status, bias, tick]);
  const price = override || close;
  return (
    <main className="flex h-dvh min-h-0 flex-col text-xs">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
        <strong>/dev/analysis</strong><span data-testid="mode">{MOCK_ENABLED ? "Kịch bản mẫu (dữ liệu giả)" : "Engine thật"}</span>
        <label className="sr-only" htmlFor="dev-sym">Mã</label>
        <select id="dev-sym" className="min-h-9 rounded-sm border border-line bg-bg px-2" value={symbol} onChange={(e) => setSymbol(e.target.value)}>{(list.length ? list.map((i) => i.symbol) : [symbol]).slice(0, 40).map((x) => <option key={x}>{x}</option>)}</select>
        <div role="radiogroup" aria-label="Khung thời gian" className="flex">{TIMEFRAMES.map((t) => <button key={t} role="radio" aria-checked={tf === t} onClick={() => setTf(t)} className={`min-h-9 min-w-9 px-2 ${tf === t ? "border-b-2 border-brand text-brand-text" : "text-muted"}`}>{t}</button>)}</div>
        {MOCK_ENABLED && <>
          <label className="sr-only" htmlFor="dev-status">Trạng thái mẫu</label><select id="dev-status" className="min-h-9 rounded-sm border border-line bg-bg px-2" value={status} onChange={(e) => setStatus(e.target.value as Status)}>{STATUSES.map((x) => <option key={x}>{x}</option>)}</select>
          <label className="sr-only" htmlFor="dev-bias">Hướng mẫu</label><select id="dev-bias" className="min-h-9 rounded-sm border border-line bg-bg px-2" value={bias} onChange={(e) => setBias(e.target.value as "up" | "down")}><option value="up">up</option><option value="down">down</option></select>
        </>}
        <label className="flex items-center gap-1">Giá hiện tại (thử lệch)<input id="dev-price" inputMode="decimal" className="min-h-9 w-28 rounded-sm border border-line bg-bg px-2" placeholder={close ?? ""} value={override} onChange={(e) => setOverride(e.target.value)} /></label>
      </div>
      <div className="relative min-h-0 flex-1 bg-bg" data-panel="chart"><DevChart symbol={symbol} tf={tf} tick={tick} overlay={overlay} onLast={setClose} />
        <AnalysisDock symbol={symbol} timeframe={tf} tick={tick} lastPrice={price} dataLabel={MOCK_ENABLED ? "Dữ liệu giả" : "Dữ liệu thật"} fetcher={fetcher} onOverlay={setOverlay} onFill={setFilled} />
      </div>
      <div data-testid="mock-ticket" className="flex flex-wrap items-center gap-3 border-t border-line p-2">
        <strong>Phiếu lệnh thử (không gửi được)</strong>
        <span>Phía: <b data-testid="f-side">{filled ? (filled.side === "buy" ? "Mua" : "Bán") : "—"}</b></span><span>Giá: <b data-testid="f-price">{filled?.price ?? "—"}</b></span><span>SL: <b data-testid="f-sl">{filled?.sl ?? "—"}</b></span><span>TP: <b data-testid="f-tp">{filled?.tp ?? "—"}</b></span>
      </div>
    </main>
  );
}
