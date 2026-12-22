"use client";
import { Eye, EyeOff, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { CATALOG, indLabel, isListed, newIndicator, PALETTE, patchIndicator, removeIndicator, validateParams, type ChartPrefs, type IndConfig, type IndKind } from "@/lib/charts/config";

const GROUPS = ["Tất cả", "Xu hướng", "Động lượng", "Biến động", "Khối lượng"] as const;
type Group = (typeof GROUPS)[number];
const STUDIES: Record<IndKind, { group: Exclude<Group, "Tất cả">; keywords: string }> = {
  sma: { group: "Xu hướng", keywords: "simple moving average đường trung bình đơn giản" },
  ema: { group: "Xu hướng", keywords: "exponential moving average đường trung bình hàm mũ" },
  wma: { group: "Xu hướng", keywords: "weighted moving average đường trung bình trọng số" },
  vwma: { group: "Khối lượng", keywords: "volume weighted moving average" },
  vwap: { group: "Khối lượng", keywords: "volume weighted average price" },
  sar: { group: "Xu hướng", keywords: "PSAR" },
  supertrend: { group: "Xu hướng", keywords: "super trend ATR" },
  bb: { group: "Biến động", keywords: "BOLL BB bands dải bollinger" },
  sr: { group: "Xu hướng", keywords: "support resistance pivot" },
  volume: { group: "Khối lượng", keywords: "VOL khối lượng giao dịch" },
  atr: { group: "Biến động", keywords: "average true range" },
  rsi: { group: "Động lượng", keywords: "relative strength index sức mạnh tương đối" },
  macd: { group: "Động lượng", keywords: "moving average convergence divergence" },
  stoch: { group: "Động lượng", keywords: "stoch oscillator %K %D" },
  obv: { group: "Khối lượng", keywords: "on balance volume" },
  cci: { group: "Động lượng", keywords: "commodity channel index" },
};
const searchable = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").trim();

/** Bảng chỉ báo: thêm, bớt, đổi tham số (kiểm tra ràng buộc), màu, ẩn/hiện. */
export function IndicatorPanel({ open, onOpenChange, prefs, onPrefs, active, onActiveChange }: {
  open: boolean; onOpenChange: (open: boolean) => void; prefs: ChartPrefs; onPrefs: (prefs: ChartPrefs) => void;
  active: boolean; onActiveChange: (active: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<Group>("Tất cả");
  const terms = searchable(query).split(/\s+/);
  const kinds = (Object.keys(CATALOG) as IndKind[]).filter((kind) => {
    const def = CATALOG[kind], study = STUDIES[kind];
    return isListed(kind) && (group === "Tất cả" || study.group === group)
      && terms.every((term) => searchable(`${def.label} ${study.keywords}`).includes(term));
  });

  const add = (kind: IndKind) => {
    onPrefs({ ...prefs, indicators: [...prefs.indicators, newIndicator(kind, { color: PALETTE[prefs.indicators.length % PALETTE.length] })] });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Chỉ báo biểu đồ" className="max-h-[85dvh] max-w-2xl">
        <div className="mb-3 flex gap-2 border-b border-line pb-2">
          <Button size="sm" variant={active ? "ghost" : "outline"} aria-pressed={!active} onClick={() => onActiveChange(false)}>Khám phá</Button>
          <Button size="sm" variant={active ? "outline" : "ghost"} aria-pressed={active} onClick={() => onActiveChange(true)}>Đã thêm ({prefs.indicators.length})</Button>
        </div>
        {active ? (
          prefs.indicators.length ? <ul className="space-y-3">{prefs.indicators.map((c) => <Item key={c.id} c={c} prefs={prefs} onPrefs={onPrefs} />)}</ul>
            : <p className="p-4 text-sm text-muted">Chưa có chỉ báo nào trên biểu đồ.</p>
        ) : (
          <>
            <label className="flex min-h-11 items-center gap-2 rounded-md border border-line px-3 focus-within:border-brand">
              <Search className="size-4 text-muted" aria-hidden />
              <span className="sr-only">Tìm chỉ báo</span>
              <input type="search" placeholder="Tìm EMA, RSI, khối lượng…" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
            </label>
            <div className="my-3 flex flex-wrap gap-1" aria-label="Nhóm chỉ báo">
              {GROUPS.map((item) => <Button key={item} size="sm" variant={item === group ? "outline" : "ghost"} aria-pressed={item === group} onClick={() => setGroup(item)}>{item}</Button>)}
            </div>
            {kinds.length === 0
              ? <p role="status" className="py-4 text-sm text-muted">Không tìm thấy chỉ báo phù hợp.</p>
              : <ul className="divide-y divide-line rounded-md border border-line">{kinds.map((kind) => {
                const def = CATALOG[kind];
                const count = prefs.indicators.filter((item) => item.kind === kind).length;
                return (
                  <li key={kind}>
                    <button type="button" onClick={() => add(kind)} aria-label={`Thêm ${def.label}`} className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-brand-soft">
                      <span><span className="block text-sm font-medium">{def.label}</span><span className="block text-xs text-muted">{STUDIES[kind].group} · {def.overlay ? "Trên biểu đồ" : "Ngăn riêng"}{count > 0 ? ` · Đã thêm ${count}` : ""}</span></span>
                      <Plus className="size-4 shrink-0" aria-hidden />
                    </button>
                  </li>
                );
              })}</ul>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Item({ c, prefs, onPrefs }: { c: IndConfig; prefs: ChartPrefs; onPrefs: (p: ChartPrefs) => void }) {
  const def = CATALOG[c.kind];
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(c.params).map(([k, v]) => [k, String(v)])));
  const toNum = (d: Record<string, string>) => Object.fromEntries(def.fields.map((f) => [f.key, d[f.key] === "" || d[f.key] === undefined ? NaN : Number(d[f.key])]));
  const err = validateParams(c.kind, toNum(draft));
  const set = (key: string, v: string) => {
    const next = { ...draft, [key]: v }; setDraft(next);
    const p = toNum(next);
    if (!validateParams(c.kind, p)) onPrefs(patchIndicator(prefs, c.id, { params: p })); // chỉ áp dụng khi hợp lệ
  };
  return (
    <li className="rounded-md border border-line p-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2"><span className="size-3 shrink-0 rounded-full" style={{ background: `var(--${c.color})` }} aria-hidden /><span className="truncate text-sm font-medium">{indLabel(c)}</span></div>
        <div className="flex">
          <button onClick={() => onPrefs(patchIndicator(prefs, c.id, { visible: !c.visible }))} aria-pressed={c.visible} aria-label={c.visible ? `Ẩn ${indLabel(c)}` : `Hiện ${indLabel(c)}`} className="inline-flex size-11 items-center justify-center rounded-md hover:bg-brand-soft md:size-9">{c.visible ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4 text-muted" aria-hidden />}</button>
          <button onClick={() => onPrefs(removeIndicator(prefs, c.id))} aria-label={`Xoá ${indLabel(c)}`} className="inline-flex size-11 items-center justify-center rounded-md text-down hover:bg-brand-soft md:size-9"><Trash2 className="size-4" aria-hidden /></button>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {def.fields.map((f) => (
          <label key={f.key} className="text-xs text-muted">{f.label}
            {f.options ? (
              <select value={draft[f.key]} onChange={(e) => set(f.key, e.target.value)} className="mt-1 min-h-11 w-full rounded-md border border-line bg-bg px-2 text-sm text-fg md:min-h-9">{f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            ) : (
              <input inputMode="decimal" value={draft[f.key]} onChange={(e) => set(f.key, e.target.value.replace(/[^0-9.]/g, ""))} aria-invalid={!!err} className="mt-1 min-h-11 w-full rounded-md border border-line bg-bg px-2 text-sm text-fg md:min-h-9" />
            )}
          </label>
        ))}
      </div>
      {err && <p role="alert" className="mt-1 text-xs text-down">{err}</p>}
      <div className="mt-2 flex flex-wrap gap-1" role="radiogroup" aria-label="Màu">
        {PALETTE.map((col) => <button key={col} role="radio" aria-checked={c.color === col} aria-label={`Màu ${col.replace("series-", "")}`} onClick={() => onPrefs(patchIndicator(prefs, c.id, { color: col }))} className="inline-flex size-11 items-center justify-center md:size-8"><span className={`size-5 rounded-full ring-offset-2 ring-offset-bg ${c.color === col ? "ring-2 ring-fg" : ""}`} style={{ background: `var(--${col})` }} /></button>)}
      </div>
    </li>
  );
}
