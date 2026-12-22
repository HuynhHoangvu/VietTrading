/** Chia chiều cao các ngăn của biểu đồ (ngăn giá ở trên, các ngăn chỉ báo bên dưới). Hàm thuần để test và để chú giải đặt đúng chỗ.
 *  Quy tắc giống TradingView: ngăn giá luôn chiếm phần lớn (>= PRICE_SHARE chiều cao, 30% khi đang phóng to một ngăn), các ngăn chỉ báo chia phần còn lại.
 *  Tổng chiều cao các ngăn LUÔN vừa khung: lightweight-charts tự co ngăn khi tổng vượt khung, lúc đó chú giải (tính theo hàm này) sẽ lệch khỏi ngăn thật. */
export const COLLAPSED_H = 24, AXIS_H = 28, MIN_PRICE_H = 120, MIN_PANE_H = 36, HARD_MIN_PANE_H = 20, PRICE_SHARE = 0.5, MAX_SHARE = 0.3;
export interface PaneSpec { id: string; collapsed: boolean }
export interface PaneLayout { heights: number[]; tops: number[] }

/** total = chiều cao khung biểu đồ. maximized: id của ngăn chỉ báo được phóng to, hoặc "price" (thu gọn hết ngăn chỉ báo), hoặc null. */
export function layoutPanes(total: number, lower: PaneSpec[], maximized: string | null): PaneLayout {
  const avail = Math.max(0, total - AXIS_H), n = lower.length;
  const normal = Math.min(140, Math.max(80, Math.round(avail * 0.2)));
  let hs = lower.map((p) => (p.collapsed || maximized === "price" ? COLLAPSED_H : p.id === maximized ? Math.round(avail * 0.6) : normal));
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const priceMin = Math.max(MIN_PRICE_H, Math.round(avail * (maximized && maximized !== "price" ? MAX_SHARE : PRICE_SHARE)));
  const room = avail - priceMin - n; // phần dành cho các ngăn chỉ báo (đã trừ 1px đường phân cách mỗi ngăn)
  const open = lower.map((p, i) => (hs[i]! > COLLAPSED_H ? i : -1)).filter((i) => i >= 0);
  if (sum(hs) > room && open.length) { // không đủ chỗ: co các ngăn đang mở theo tỉ lệ (không dưới MIN_PANE_H), ngăn thu gọn giữ nguyên
    const fixed = sum(hs) - sum(open.map((i) => hs[i]!)), cur = sum(open.map((i) => hs[i]!)), budget = Math.max(open.length * MIN_PANE_H, room - fixed);
    hs = hs.map((h, i) => (open.includes(i) ? Math.max(MIN_PANE_H, Math.floor((h * budget) / cur)) : h));
  }
  let price = avail - sum(hs) - n;
  if (price < MIN_PRICE_H && open.length) { // quá nhiều ngăn so với chiều cao: ngăn giá giữ tối thiểu, ngăn chỉ báo co tiếp (đến HARD_MIN_PANE_H)
    const fixed = sum(hs) - sum(open.map((i) => hs[i]!)), cur = sum(open.map((i) => hs[i]!)), budget = Math.max(open.length * HARD_MIN_PANE_H, avail - MIN_PRICE_H - n - fixed);
    hs = hs.map((h, i) => (open.includes(i) ? Math.max(HARD_MIN_PANE_H, Math.floor((h * budget) / cur)) : h));
    price = avail - sum(hs) - n;
  }
  const heights = [Math.max(price, 1), ...hs], tops: number[] = [];
  heights.reduce((t, h) => (tops.push(t), t + h + 1), 0);
  return { heights, tops };
}
