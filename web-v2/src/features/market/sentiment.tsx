"use client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useSentiment } from "@/lib/api/hooks";
import { MOCK_ENABLED } from "@/lib/config";
import { fmtDate } from "@/lib/format";
import { bandOf, labelOf, type Band } from "@/lib/market/sentiment";
import { cn } from "@/lib/utils";
import { Sparkline } from "./widgets";
import { tr } from "@/i18n/runtime";

const BANDS: { band: Band; from: number; to: number; cls: string }[] = [
  { band: "extreme_fear", from: 0, to: 25, cls: "stroke-down" }, { band: "fear", from: 25, to: 45, cls: "stroke-down/50" }, { band: "neutral", from: 45, to: 56, cls: "stroke-muted" },
  { band: "greed", from: 56, to: 75, cls: "stroke-up/50" }, { band: "extreme_greed", from: 75, to: 100, cls: "stroke-up" },
];
const TONE = { extreme_fear: "text-down", fear: "text-down", neutral: "text-muted", greed: "text-up", extreme_greed: "text-up" } as const;
const R = 80, CX = 100, CY = 95;
const pt = (v: number) => { const a = Math.PI * (1 - v / 100); return [CX + R * Math.cos(a), CY - R * Math.sin(a)] as const; };
const arc = (a: number, b: number) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${R} ${R} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`; };

/** Đồng hồ 0-100. Vẽ SVG thuần, có role=meter và chữ cho trình đọc màn hình. */
export function Gauge({ value, label }: { value: number; label: string }) {
  const [nx, ny] = pt(value);
  return (
    <svg role="meter" aria-label={tr("ui.market.sentiment.chiSoSoHai")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={`${value}, ${label}`} viewBox="0 0 200 124" className="w-44 shrink-0">
      {BANDS.map((b) => <path key={b.band} d={arc(b.from, b.to)} fill="none" strokeWidth="12" className={b.cls} />)}
      <line x1={CX} y1={CY} x2={nx} y2={ny} strokeWidth="3" strokeLinecap="round" className="stroke-fg" />
      <circle cx={CX} cy={CY} r="5" className="fill-fg" />
      <text x={CX} y={CY + 27} textAnchor="middle" className="fill-fg text-[15px] font-bold">{value}</text>
    </svg>
  );
}

function Past({ label, v }: { label: string; v: number | null }) {
  return <div><dt className="text-xs text-muted">{label}</dt><dd className={cn("text-sm font-semibold tabular-nums", v !== null && TONE[bandOf(v)])}>{v === null ? "—" : <>{v} <span className="text-xs font-normal text-muted">{labelOf(v)}</span></>}</dd></div>;
}

/** Khối chỉ số Sợ hãi và Tham lam. Chỉ là chỉ số của cả thị trường crypto, không phải của từng coin. Ẩn khi máy chủ chưa có dữ liệu. */
export function SentimentBlock() {
  const q = useSentiment(), s = q.data;
  if (q.isPending) return <Card className="h-[364px] animate-pulse md:h-[190px]" aria-busy aria-label={tr("ui.market.sentiment.dangTaiChiSo")} />;
  if (!s) return null;
  const label = s.label, up = s.history.length > 1 ? s.history[s.history.length - 1]! >= s.history[0]! : true;
  return (
    <Card aria-label={tr("ui.market.sentiment.chiSoSoHai")} className="flex flex-col gap-4 md:flex-row md:items-center">
      <div className="flex flex-col items-center">
        <Gauge value={s.value} label={label} />
        <p className={cn("-mt-1 text-sm font-semibold", TONE[bandOf(s.value)])} data-testid="sentiment-label">{label}</p>
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">{tr("ui.market.sentiment.chiSoSoHai2")}</h2>
          {(s.is_sample || MOCK_ENABLED) && <Badge title={tr("ui.market.sentiment.soMauCoDinh")}>{tr("ui.market.sentiment.duLieuMau")}</Badge>}{s.stale && <Badge tone="warn" title={tr("ui.market.sentiment.nguonKhongTraSo")}>{tr("ui.market.sentiment.cu")}</Badge>}
        </div>
        <dl className="grid grid-cols-3 gap-3"><Past label={tr("ui.market.sentiment.homNay")} v={s.value} /><Past label={tr("ui.market.sentiment.homQua")} v={s.yesterday} /><Past label={tr("ui.market.sentiment.tuanTruoc")} v={s.last_week} /></dl>
        {s.history.length > 1 && <div><p className="text-xs text-muted">{tr("ui.market.sentiment.30Ngay")}</p><Sparkline values={s.history} up={up} label={tr("ui.market.sentiment.chiSoSoHai3")} /></div>}
        <p className="text-xs text-muted" title={s.source}>{s.source.split(" (")[0]}{s.as_of ? ` · ${fmtDate(s.as_of.slice(0, 10))}` : ""}</p>
      </div>
    </Card>
  );
}
