"use client";
import { BarChart3, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { friendly } from "@/lib/api/problem";
import type { Timeframe } from "@/lib/charts/candles";
import { cn } from "@/lib/utils";
import { buildAnswer, fmtUtc, type AnswerBlock, type Scenario } from "./answer";
import { checkFill, FILL_NOTE, type FillContext, type TicketFill } from "./fill";
import { fetchScenario, type ScenarioFetcher } from "./fetcher";
import { toOverlay, type ScenarioOverlay } from "./scenario-layer";

export const SWITCH_LABEL = "Hiện đường kịch bản trên biểu đồ";

interface Msg { id: number; symbol: string; tf: Timeframe; nonce: number; status: "loading" | "ok" | "error"; scenario?: Scenario; error?: string }

export interface AnalysisDockProps {
  symbol: string; timeframe: Timeframe; tick: string;
  lastPrice?: string | null; priceStale?: boolean; band?: FillContext["band"];
  /** Trạng thái dữ liệu giá đang hiển thị (vd "Trực tiếp", "Giá cũ"), ghi vào ảnh chụp ngữ cảnh. */
  dataLabel?: string;
  /** Điều khiển từ ngoài (nút "Phân tích" trên thanh thông tin). Bỏ trống thì panel tự giữ trạng thái. */
  open?: boolean; onOpenChange?: (open: boolean) => void;
  hideLauncher?: boolean;
  /** Lớp kịch bản cho biểu đồ; null là xoá sạch. Chỉ phát ra khi công tắc bật và câu trả lời mới nhất đúng mã, đúng khung. */
  onOverlay?: (o: ScenarioOverlay | null) => void;
  /** Điền phiếu lệnh. Dock KHÔNG gửi, sửa hay hủy lệnh. */
  onFill?: (f: TicketFill) => void;
  fetcher?: ScenarioFetcher;
  className?: string;
}

export function AnalysisDock(p: AnalysisDockProps) {
  const { symbol, timeframe, fetcher = fetchScenario, onOverlay, onFill } = p;
  const [innerOpen, setInnerOpen] = useState(false), open = p.open ?? innerOpen;
  const setOpen = (v: boolean) => { setInnerOpen(v); p.onOpenChange?.(v); };
  const [msgs, setMsgs] = useState<Msg[]>([]), [nonce, setNonce] = useState(0), [show, setShow] = useState(false);
  const [fillNote, setFillNote] = useState<{ ok: boolean; text: string } | null>(null), [checking, setChecking] = useState(false);
  const asked = useRef<string | null>(null), seq = useRef(0), live = useRef(p), fetcherRef = useRef(fetcher);
  live.current = p; fetcherRef.current = fetcher;

  // Chỉ gọi API khi panel MỞ. Đổi mã/khung hoặc đóng panel thì huỷ yêu cầu đang bay; câu cũ giữ lại kèm nhãn mã/khung của nó.
  useEffect(() => {
    if (!open) return;
    const key = `${symbol}|${timeframe}|${nonce}`;
    if (asked.current === key) return;
    asked.current = key;
    const id = ++seq.current, ac = new AbortController();
    let pending = true;
    setMsgs((m) => [...m, { id, symbol, tf: timeframe, nonce, status: "loading" as const }].slice(-8));
    const upd = (patch: Partial<Msg>) => setMsgs((m) => m.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    fetcherRef.current(symbol, timeframe, ac.signal).then((s) => {
      if (!pending) return;
      pending = false;
      // Máy chủ trả sai mã hoặc khung thì không nhận (không gắn vào mã đang xem).
      if (s.symbol !== symbol || s.timeframe !== timeframe) upd({ status: "error", error: `Máy chủ trả kịch bản của ${s.symbol} ${s.timeframe}, không khớp ${symbol} ${timeframe}.` });
      else upd({ status: "ok", scenario: s });
    }, (e) => { if (!pending) return; pending = false; upd({ status: "error", error: friendly(e).message }); });
    return () => { if (!pending) return; pending = false; asked.current = null; ac.abort(); setMsgs((m) => m.filter((x) => x.id !== id)); };
  }, [open, symbol, timeframe, nonce]);

  const last = msgs[msgs.length - 1];
  const current = last && last.symbol === symbol && last.tf === timeframe ? last : undefined;
  const overlay = useMemo(() => (show && current?.status === "ok" ? toOverlay(current.scenario) : null), [show, current]);
  useEffect(() => { onOverlay?.(overlay); }, [overlay, onOverlay]);
  useEffect(() => () => onOverlay?.(null), [onOverlay]);
  useEffect(() => { setFillNote(null); }, [symbol, timeframe, last?.id]);
  const canDraw = !!(current?.status === "ok" && toOverlay(current.scenario));

  const refill = useCallback(async () => {
    const shown = current?.scenario; if (!shown) return;
    setChecking(true); setFillNote(null);
    try {
      const fresh = await fetcherRef.current(symbol, timeframe, new AbortController().signal), now = live.current;
      if (now.symbol !== symbol || now.timeframe !== timeframe) { setFillNote({ ok: false, text: "Bạn đã đổi mã hoặc khung trong lúc kiểm lại, chưa điền gì." }); return; }
      if (fresh.input_hash !== shown.input_hash) {
        setMsgs((m) => [...m, { id: ++seq.current, symbol, tf: timeframe, nonce, status: "ok" as const, scenario: fresh }].slice(-8));
        setFillNote({ ok: false, text: "Kịch bản vừa thay đổi so với câu trả lời đang xem, chưa điền gì. Đã thêm câu trả lời mới, xem lại rồi bấm điền." });
        return;
      }
      const r = checkFill(fresh, { symbol: now.symbol, timeframe: now.timeframe, lastPrice: now.lastPrice, priceStale: now.priceStale, tick: now.tick, band: now.band });
      if (!r.ok) { setFillNote({ ok: false, text: `Không điền phiếu: ${r.reason}` }); return; }
      onFill?.(r.fill);
      setFillNote({ ok: true, text: `Đã điền phiếu (${r.fill.side === "buy" ? "mua" : "bán"}, giá ${r.fill.price}, SL ${r.fill.sl}, TP ${r.fill.tp}). Bạn kiểm tra rồi tự bấm gửi.` });
    } catch (e) { setFillNote({ ok: false, text: `Không kiểm lại được kịch bản: ${friendly(e).message}` }); } finally { setChecking(false); }
  }, [current, symbol, timeframe, nonce, onFill]);

  const idea = current?.scenario?.idea;
  return (
    <>
      {!open && !p.hideLauncher && (
        <Button variant="outline" size="sm" className={cn("absolute bottom-2 right-2 z-20 shadow", p.className)} onClick={() => setOpen(true)} aria-label="Mở phân tích"><BarChart3 className="size-4" aria-hidden />Phân tích</Button>
      )}
      {open && (
        <aside aria-label="Phân tích kịch bản" data-testid="analysis-dock" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
          className={cn("absolute inset-x-0 bottom-0 z-30 max-sm:fixed max-sm:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] max-sm:z-40 flex max-h-[80%] flex-col border border-line bg-bg text-xs shadow-lg max-sm:rounded-t-lg sm:inset-x-auto sm:bottom-2 sm:left-2 sm:top-2 sm:max-h-none sm:w-[380px] sm:rounded-lg", p.className)}>
          <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
            <h2 className="whitespace-nowrap text-sm font-semibold">Phân tích</h2>
            <Badge data-testid="ctx-chip">{symbol} · {timeframe}</Badge>
            <span className="ml-auto flex items-center gap-1">
              <Button variant="ghost" size="sm" className="min-h-11 whitespace-nowrap px-2 md:min-h-8" onClick={() => setNonce((n) => n + 1)} disabled={last?.status === "loading" && last.nonce === nonce}><RefreshCw className="size-3.5" aria-hidden />Phân tích lại</Button>
              <Button variant="ghost" size="icon" className="min-h-11 md:min-h-8 md:min-w-8" onClick={() => setOpen(false)} aria-label="Đóng phân tích"><X className="size-4" aria-hidden /></Button>
            </span>
          </header>
          <p data-testid="ctx-row" className="shrink-0 border-b border-line px-3 py-1 text-[11px] text-muted">Ngữ cảnh: {symbol} · {timeframe}{p.lastPrice ? ` · giá ${p.lastPrice}` : ""}{p.dataLabel ? ` · ${p.dataLabel}` : ""}</p>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
            {msgs.map((m) => <MsgView key={m.id} m={m} stale={!(m.symbol === symbol && m.tf === timeframe)} dim={m !== last} />)}
          </div>
          <footer className="shrink-0 space-y-2 border-t border-line p-3">
            <button role="switch" aria-checked={show} onClick={() => setShow((v) => !v)} disabled={!canDraw} className="flex min-h-11 w-full items-center gap-2 text-left disabled:opacity-50 md:min-h-8">
              <span aria-hidden className={cn("inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors", show ? "bg-brand" : "bg-line")}><span className={cn("size-3 rounded-full bg-fg transition-transform", show && "translate-x-3")} /></span>
              {SWITCH_LABEL}
            </button>
            <div>
              <Button variant="outline" size="sm" className="w-full" onClick={() => void refill()} loading={checking} disabled={!idea || !current || !onFill} aria-describedby="fill-note">Điền phiếu lệnh</Button>
              <p id="fill-note" className="mt-1 text-[11px] text-muted">{FILL_NOTE}{!idea && current?.status === "ok" ? ". Chưa có vùng tham khảo để điền." : ""}</p>
              {fillNote && <p role="status" data-testid="fill-note" className={cn("mt-1 rounded-sm border px-2 py-1", fillNote.ok ? "border-up text-up" : "border-ref text-ref")}>{fillNote.text}</p>}
            </div>
          </footer>
        </aside>
      )}
    </>
  );
}

function MsgView({ m, stale, dim }: { m: Msg; stale: boolean; dim: boolean }) {
  const at = m.scenario ? fmtUtc(m.scenario.as_of) : null;
  return (
    <article aria-label={`Câu trả lời ${m.symbol} ${m.tf}`} data-testid="answer" data-symbol={m.symbol} data-tf={m.tf} className={cn("rounded-md border border-line p-2", dim && "opacity-60")}>
      <p className="mb-1 flex flex-wrap items-center gap-1 text-[11px] text-muted"><Badge tone="brand">{m.symbol} · {m.tf}</Badge>{at && <span>nến đóng {at}</span>}{stale && <Badge tone="warn">Câu cũ, không còn là ngữ cảnh hiện tại</Badge>}</p>
      {m.status === "loading" && <p role="status">Đang phân tích {m.symbol} {m.tf}...</p>}
      {m.status === "error" && <p role="alert" className="text-down">Không phân tích được: {m.error}</p>}
      {m.status === "ok" && m.scenario && buildAnswer(m.scenario).map((b, i) => <BlockView key={i} b={b} />)}
    </article>
  );
}

function BlockView({ b }: { b: AnswerBlock }) {
  if (b.kind === "heading") return <h3 className="mb-1 text-sm font-semibold">{b.text}</h3>;
  if (b.kind === "text") return <p className="mb-1.5 leading-5">{b.text}</p>;
  if (b.kind === "facts") return <dl className="mb-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums"><dt className="col-span-2 mt-1 text-[11px] font-medium text-muted">{b.title}</dt>{b.rows.map(([k, v], i) => <div key={i} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}</dl>;
  return (
    <section aria-label={b.title} data-testid="hint" className="mt-2 rounded-sm border border-dashed border-line bg-bg-alt p-2">
      <h4 className="mb-1 font-semibold">{b.title}</h4>
      {b.lines.map((l, i) => <p key={i} className="mb-1 leading-5">{l}</p>)}
      <p className="mt-1.5 text-[11px] leading-4 text-muted">{b.footer}</p>
    </section>
  );
}
