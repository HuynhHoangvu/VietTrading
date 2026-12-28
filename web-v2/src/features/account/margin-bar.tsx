import { dec } from "@/lib/money";
import { marginZone, ZONE_LABEL, type MarginZone } from "@/lib/trading/margin";
import { fmtPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

const COLOR: Record<MarginZone, string> = { none: "bg-muted", ok: "bg-up", call: "bg-ref", stopout: "bg-down" };

/** Thanh mức ký quỹ: xanh / vàng / đỏ theo margin_call_level và stop_out_level. Thang 0 đến 3 lần ngưỡng margin call. */
export function MarginBar({ level, callLevel = "100", stopOut = "50", compact = false }: { compact?: boolean; level: string | null | undefined; callLevel?: string; stopOut?: string }) {
  const zone = marginZone(level, callLevel, stopOut);
  const c = dec(callLevel)?.toNumber() ?? 100, so = dec(stopOut)?.toNumber() ?? 50, max = c * 3;
  const pos = (n: number) => `${Math.max(0, Math.min(100, (n / max) * 100))}%`;
  const l = dec(level)?.toNumber();
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-muted">{tr("ui.account.marginBar.mucKyQuy")}</span>
        <span className={cn("font-semibold tabular-nums", zone === "stopout" && "text-down", zone === "call" && "text-ref")} data-zone={zone}>{level ? fmtPercent(level) : "—"} · {ZONE_LABEL[zone]}</span>
      </div>
      <div role="meter" aria-label={tr("ui.account.marginBar.mucKyQuy")} aria-valuemin={0} aria-valuemax={max} aria-valuenow={l === undefined ? undefined : Math.min(l, max)} aria-valuetext={`${level ?? tr("ui.account.marginBar.chuaCoViThe")}%, ${ZONE_LABEL[zone]}`} className="relative h-2.5 rounded-full bg-bg-alt ring-1 ring-line">
        <div className={cn("h-full rounded-full", COLOR[zone])} style={{ width: l === undefined ? "0%" : pos(Math.max(l, 0)) }} />
        {[so, c].map((t) => <span key={t} aria-hidden className="absolute -top-0.5 h-3.5 w-px bg-fg/60" style={{ left: pos(t) }} />)}
      </div>
      <p className={cn("mt-1 text-[11px] text-muted", !compact && "sm:hidden")}>Stop-out {so}% · Margin call {c}%</p>
      {!compact && <div className="relative mt-1 hidden h-4 text-[11px] text-muted sm:block" aria-hidden>
        <span className="absolute -translate-x-1/2" style={{ left: pos(so) }}>Stop-out {so}%</span>
        <span className="absolute -translate-x-1/2" style={{ left: pos(c) }}>Margin call {c}%</span>
      </div>}
    </div>
  );
}
