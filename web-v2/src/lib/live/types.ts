// Kiểu tin WebSocket của gateway cho giá trực tiếp. Hợp đồng: services/gateway/README.md (mục "Sổ lệnh và khớp lệnh") và contracts/events.schema.json.
export type Level = { price: string; size: string };
export type Tick = { v: 1; type: "tick"; symbol: string; ts: number; bid: string; ask: string; last: string; stale?: boolean };
/** Ảnh chụp ĐẦY ĐỦ top-N mỗi tin (không phải delta): bỏ tin cũ vẫn đúng. */
export type BookMsg = {
  v: 1; type: "orderbook"; symbol: string; source: "okx" | "sim"; simulated: boolean;
  seq: number; ts: number; stale?: boolean; bids: Level[]; asks: Level[];
};
export type TradePrint = { id: string; time: number; price: string; size: string; side: "buy" | "sell" };
/** `snapshot: true` = lịch sử gần nhất gửi lúc đăng ký; không có = lô lệnh khớp mới (cũ trước, mới sau). */
export type TradesMsg = { v: 1; type: "trades"; symbol: string; source: "okx" | "sim"; simulated: boolean; snapshot?: boolean; trades: TradePrint[] };
export type LiveMsg = Tick | BookMsg | TradesMsg;

export type LiveStatus = "idle" | "connecting" | "open" | "retrying" | "paused";

export interface LiveState {
  tick?: Tick;
  book?: BookMsg;
  /** Mới nhất trước, tối đa `maxTrades`. */
  trades: TradePrint[];
  /** Lúc nhận tin cuối (ms, giờ máy). */
  lastMessageAt: number;
}
