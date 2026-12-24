import { trMap } from "@/i18n/runtime";
/** Chỉ số Sợ hãi và Tham lam của crypto (nguồn alternative.me): MỘT giá trị cho cả thị trường crypto, cập nhật mỗi ngày.
 *  KHÔNG phải chỉ số riêng của từng coin, không áp cho vàng hay dầu. Endpoint GET /v1/market/sentiment do backend cung cấp (chưa có trong contract). */
export const SENTIMENT_ENDPOINT = "/v1/market/sentiment";

export type Band = "extreme_fear" | "fear" | "neutral" | "greed" | "extreme_greed";
export const BAND_LABEL: Record<Band, string> = trMap({ extreme_fear: "ui.market.sentiment.band.extreme_fear", fear: "ui.market.sentiment.band.fear", neutral: "ui.market.sentiment.band.neutral", greed: "ui.market.sentiment.band.greed", extreme_greed: "ui.market.sentiment.band.extreme_greed" });
/** Ngưỡng tự chọn (chưa đối chiếu với tài liệu chính thức của nguồn): <25, <45, <=55, <75, còn lại. */
export function bandOf(v: number): Band {
  return v < 25 ? "extreme_fear" : v < 45 ? "fear" : v <= 55 ? "neutral" : v < 75 ? "greed" : "extreme_greed";
}
const BY_EN: Record<string, Band> = { "extreme fear": "extreme_fear", fear: "fear", neutral: "neutral", greed: "greed", "extreme greed": "extreme_greed" };
/** Nhãn tiếng Việt: ưu tiên nhãn tiếng Anh của nguồn nếu nhận ra, không thì tính từ giá trị. */
export function labelOf(v: number, serverLabel?: string | null): string {
  const b = serverLabel ? BY_EN[serverLabel.trim().toLowerCase()] : undefined;
  return BAND_LABEL[b ?? bandOf(v)];
}
const score = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100 ? Math.round(x) : null);
/** Dạng dùng trong giao diện, suy ra từ phản hồi của máy chủ. */
export interface Sentiment { value: number; label: string; source: string; as_of: string; stale: boolean; is_sample: boolean; yesterday: number | null; last_week: number | null; history: number[] /* cũ trước, mới sau */ }
/** Phản hồi của GET /v1/market/sentiment (T1): value, classification(_vi), as_of, history[{time,value}] mới nhất trước, source, scope, stale. */
export function parseSentiment(x: unknown): Sentiment | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>, value = score(o.value);
  if (value === null || typeof o.source !== "string") return null;
  const newestFirst = (Array.isArray(o.history) ? o.history : []).map((h) => score((h as { value?: unknown } | null)?.value)).filter((v): v is number => v !== null);
  const vi = typeof o.classification_vi === "string" && o.classification_vi ? o.classification_vi : null;
  return {
    value, label: vi ?? labelOf(value, typeof o.classification === "string" ? o.classification : null), source: o.source, as_of: typeof o.as_of === "string" ? o.as_of : "",
    stale: o.stale === true, is_sample: o.is_sample === true, yesterday: newestFirst[1] ?? null, last_week: newestFirst[7] ?? null, history: [...newestFirst].reverse(),
  };
}
