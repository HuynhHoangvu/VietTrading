"use client";
import { useEffect, useRef } from "react";
import type { EChartsCoreOption } from "echarts/core";

/** Màu lấy từ biến CSS của giao diện (sáng/tối, đảo màu tăng giảm) để biểu đồ luôn khớp theme. */
export function chartColors() {
  const s = getComputedStyle(document.documentElement), v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return { up: v("--up", "#0B7A3B"), down: v("--down", "#CC2A2A"), text: v("--fg", "#222"), muted: v("--muted", "#888"), line: v("--line", "#ddd"), brand: v("--brand", "#2563eb") };
}

/** ECharts nạp lười (chỉ các thành phần cần: cột, đường, lưới, chú thích). Dựng lại khi dữ liệu hoặc theme đổi. */
export function EChart({ build, deps, height = 260, label }: { build: (c: ReturnType<typeof chartColors>) => EChartsCoreOption; deps: unknown[]; height?: number; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const buildRef = useRef(build);
  buildRef.current = build;
  useEffect(() => {
    let chart: import("echarts/core").ECharts | undefined, dead = false, ro: ResizeObserver | undefined, mo: MutationObserver | undefined;
    void (async () => {
      const [core, charts, comps, rend] = await Promise.all([import("echarts/core"), import("echarts/charts"), import("echarts/components"), import("echarts/renderers")]);
      if (dead || !el.current) return;
      core.use([charts.BarChart, charts.LineChart, comps.GridComponent, comps.TooltipComponent, comps.LegendComponent, rend.CanvasRenderer]);
      chart = core.init(el.current);
      const draw = () => chart?.setOption(buildRef.current(chartColors()), true);
      draw();
      ro = new ResizeObserver(() => chart?.resize());
      ro.observe(el.current);
      mo = new MutationObserver(draw);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-colors"] });
    })();
    return () => { dead = true; ro?.disconnect(); mo?.disconnect(); chart?.dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return <div ref={el} role="img" aria-label={label} style={{ height }} className="w-full" />;
}
