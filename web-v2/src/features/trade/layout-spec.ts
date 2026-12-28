/** Hình học khung màn giao dịch theo bảng "Pixel spec" (docs/DAC_TA_TERMINAL_DEMO.md, khung tham chiếu 2186x1220, khe 3 px).
 *  Hàm thuần để kiểm bằng test; Terminal dùng cùng tỷ lệ này trong CSS grid, test Playwright so DOM với hàm này (sai số 8 px). */
export type PanelId = "info" | "chart" | "book" | "bottom" | "ticket";
export interface Rect { x: number; y: number; w: number; h: number }
export const REF = { w: 2186, h: 1220 } as const;
export const GAP = 3;
export const INFO_H = 42;
/** Tỷ lệ cột 1351:392:437 của bảng tham chiếu; hàng 796:375 (biểu đồ cao hơn bảng lệnh vì bảng lệnh thường gần trống, bảng gốc là 563:608). */
export const COLS = [1351, 392, 437] as const;
export const ROWS = [796, 375] as const;
/** Thanh yêu thích ở chân (ngoài bảng tham chiếu): cao 28 px, cách khung 3 px. */
export const FOOTER_H = 28;

/** Khung gồm 5 panel (khung Tài sản đã bỏ, phiếu lệnh chiếm trọn cột phải; tài sản xem ở tab "Tài sản" phía dưới) (không tính thanh yêu thích). 1 px thừa ở cuối của bảng tham chiếu (611+608=1219 trong khung 1220) được giữ nguyên. */
export function panelRects(width: number, height: number): Record<PanelId, Rect> {
  const colUnit = (width - 2 * GAP) / (COLS[0] + COLS[1] + COLS[2]);
  const c1 = Math.round(COLS[0] * colUnit), c2 = Math.round(COLS[1] * colUnit), c3 = width - c1 - c2 - 2 * GAP;
  const avail = height - 1 - INFO_H - 2 * GAP, chartH = Math.round((avail * ROWS[0]) / (ROWS[0] + ROWS[1])), bottomH = avail - chartH;
  const x2 = c1 + GAP, x3 = x2 + c2 + GAP, yChart = INFO_H + GAP, yBottom = yChart + chartH + GAP;
  return {
    info: { x: 0, y: 0, w: c1 + GAP + c2, h: INFO_H },
    chart: { x: 0, y: yChart, w: c1, h: chartH },
    book: { x: x2, y: yChart, w: c2, h: chartH },
    bottom: { x: 0, y: yBottom, w: c1 + GAP + c2, h: bottomH },
    ticket: { x: x3, y: 0, w: c3, h: yBottom + bottomH },
  };
}
