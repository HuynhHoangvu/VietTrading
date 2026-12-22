import { api, unwrap } from "@/lib/api/client";
import type { Timeframe } from "@/lib/charts/candles";
import type { Scenario } from "./answer";

export type ScenarioFetcher = (symbol: string, timeframe: Timeframe, signal: AbortSignal) => Promise<Scenario>;

/** GET /v1/analysis/scenario cho đúng mã và khung đang xem (nến đóng gần nhất). Chỉ gọi khi người dùng mở panel hoặc bấm "Phân tích lại". */
export const fetchScenario: ScenarioFetcher = (symbol, timeframe, signal) =>
  unwrap(api.GET("/analysis/scenario", { params: { query: { symbol, timeframe } }, signal }));
