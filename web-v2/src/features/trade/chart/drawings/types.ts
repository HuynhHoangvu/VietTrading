import type { cssColors } from "@/lib/theme";
import { trMap } from "@/i18n/runtime";

export interface Anchor { time: number; price: number }
export type Colors = ReturnType<typeof cssColors>;
/** Màu của hình chỉ là TÊN token (không lưu mã màu), nên đổi giao diện sáng/tối vẫn đúng. */
export const COLOR_TOKENS = ["brand", "up", "down", "ref", "text", "muted"] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];
export interface DrawingStyle { color: ColorToken; width: number; dash: "solid" | "dashed" }
export interface Drawing { id: string; tool: string; anchors: Anchor[]; style: DrawingStyle; locked?: boolean; hidden?: boolean; text?: string }
export interface DrawingHistory { past: Drawing[][]; current: Drawing[]; future: Drawing[][] }

export type DrawingGroup = "line" | "fib" | "shape" | "annotation" | "measure" | "position";
export const GROUP_LABEL: Record<DrawingGroup, string> = trMap({ line: "ui.trade.chart.drawings.group.line", fib: "ui.trade.chart.drawings.group.fib", shape: "ui.trade.chart.drawings.group.shape", annotation: "ui.trade.chart.drawings.group.annotation", measure: "ui.trade.chart.drawings.group.measure", position: "ui.trade.chart.drawings.group.position" });

/** Hệ toạ độ của một khung vẽ: đổi (time, price) sang pixel. Trả null khi nằm ngoài vùng nhìn thấy. */
export interface DrawGeometry {
  toX(time: number): number | null;
  toY(price: number): number | null;
  width: number;
  height: number;
  formatPrice(price: number): string;
  colors: Colors;
}
export interface Point { x: number; y: number }
/** `axis`: kéo neo chỉ đổi một trục (vd cạnh của hình vị thế chỉ đổi giá). */
export type Hit = { kind: "anchor"; index: number; axis?: "price" | "time" } | { kind: "body" } | null;

/** Thông số đo từ biểu đồ, công cụ cần để chọn kích thước mặc định và làm tròn. */
export interface ToolEnv {
  /** Bước giá của hợp đồng (> 0). */
  tick: number;
  /** Khoảng thời gian (giây) và khoảng giá ứng với 60 pixel trên màn hình hiện tại. */
  unit: { time: number; price: number };
}
export type Change = { index: number } | "body" | "create";

export interface OrderSketch { side: "buy" | "sell"; price: number; sl: number; tp: number }

export interface DrawingToolModule {
  id: string;
  label: string;
  group: DrawingGroup;
  /** Số neo lưu trong hình. */
  points: number;
  /** Số lần bấm để tạo (mặc định = points); nếu nhỏ hơn thì cần `expand`. */
  clicks?: number;
  expand?(clicks: Anchor[], env: ToolEnv): Anchor[] | null;
  defaultStyle: DrawingStyle;
  draw(g: DrawGeometry, d: Drawing, ctx: CanvasRenderingContext2D): void;
  hit(g: DrawGeometry, d: Drawing, p: Point): Hit;
  /** Chuẩn hoá hình sau khi tạo hoặc kéo (làm tròn, chặn phía sai). Trả null để từ chối thay đổi. */
  constrain?(d: Drawing, change: Change, env: ToolEnv): Drawing | null;
  /** Hình lưu cũ còn hợp lệ không (ngoài kiểm số neo). */
  valid?(d: Drawing): boolean;
  /** Công cụ biểu diễn một lệnh: cho nút "Đặt theo hình". */
  toOrder?(d: Drawing): OrderSketch | null;
}

export interface DrawingRepository { load(key: string): Drawing[]; save(key: string, items: Drawing[]): void }
