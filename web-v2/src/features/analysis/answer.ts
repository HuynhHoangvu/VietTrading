import type { components } from "@/lib/api/schema";

export type Scenario = components["schemas"]["Scenario"];
export type Idea = NonNullable<Scenario["idea"]>;

export const HINT_TITLE = "Gợi ý tham khảo";
export const FOOTER = "Gợi ý mang tính tham khảo, dựng từ quy tắc cố định trên dữ liệu đã đóng nến. Không phải lời khuyên đầu tư và không có xác suất thắng. Bạn tự quyết định mọi lệnh.";

/** Cụm từ bị cấm trong mọi văn bản do panel tạo ra (so khớp không phân biệt hoa thường, khoảng trắng gộp). Test quét mọi mẫu. */
export const BANNED = ["nên mua", "nên bán", "nên vào", "hãy vào lệnh", "hãy mua", "hãy bán", "chắc chắn", "chắc ăn", "sẽ tăng", "sẽ giảm", "lợi nhuận đảm bảo", "đảm bảo lợi nhuận", "đảm bảo lãi", "cam kết", "100%"];

export type AnswerBlock =
  | { kind: "heading"; text: string }
  | { kind: "text"; text: string }
  | { kind: "facts"; title: string; rows: [string, string][] }
  /** Khối cuối. none = true khi không có gợi ý (không đủ dữ liệu, đã vô hiệu...). */
  | { kind: "hint"; title: typeof HINT_TITLE; lines: string[]; none: boolean; footer: typeof FOOTER };

const BIAS = { up: "tăng", down: "giảm", range: "đi ngang" } as const;
export const STATUS_LABEL: Record<Scenario["status"], string> = {
  waiting: "Đang chờ", armed: "Sẵn sàng (đã có nến đóng vượt vùng, chờ nhịp kiểm tra lại)", triggered: "Đã kích hoạt",
  invalidated: "Đã vô hiệu", expired: "Đã hết hạn", insufficient_data: "Không đủ dữ liệu", stale_feed: "Dữ liệu cũ",
};

/** Giây Unix -> "2026-12-21 08:00 UTC" (không phụ thuộc múi giờ máy). as_of <= 0 (không có nến) -> null. */
export const fmtUtc = (sec: number): string | null => (sec > 0 ? `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : null);

/** Mọi con số lấy nguyên chuỗi từ Scenario, không tính thêm. */
export function buildAnswer(s: Scenario): AnswerBlock[] {
  const L = s.levels ?? {}, when = fmtUtc(s.as_of);
  const out: AnswerBlock[] = [{ kind: "heading", text: `${s.symbol} khung ${s.timeframe}: ${STATUS_LABEL[s.status]}` }];
  if (when) out.push({ kind: "text", text: `Dựa trên nến đã đóng cuối cùng, giờ mở ${when}.` });
  const noData = s.status === "insufficient_data" || s.status === "stale_feed";
  if (noData) {
    out.push({ kind: "text", text: `${s.status === "stale_feed" ? "Dữ liệu nến đã cũ" : "Không đủ dữ liệu để phân tích"}: ${s.reason}` });
    out.push({ kind: "hint", title: HINT_TITLE, lines: ["Không có gợi ý và không có đường kẻ trên biểu đồ ở trạng thái này."], none: true, footer: FOOTER });
    return out;
  }
  out.push({ kind: "text", text: `Kịch bản ${BIAS[s.bias]}. ${s.context}` }, { kind: "text", text: s.reason });
  if (s.evidence.length) out.push({ kind: "facts", title: "Bằng chứng", rows: s.evidence.map((e) => [e.name, e.note ? `${e.value} (${e.note})` : e.value]) });
  const rows: [string, string][] = [];
  if (L.zone_low && L.zone_high) rows.push(["Vùng tham khảo", `${L.zone_low} đến ${L.zone_high}`]);
  if (L.trigger) rows.push(["Mức kích hoạt", L.trigger]);
  if (L.invalidation) rows.push(["Mức vô hiệu", L.invalidation]);
  if (L.targets?.length) rows.push(["Mục tiêu tham khảo", L.targets.join(", ")]);
  if (rows.length) out.push({ kind: "facts", title: "Các mốc của engine", rows });

  // Chiều vượt: kịch bản tăng cần đóng nến TRÊN mốc kích hoạt, kịch bản giảm cần đóng DƯỚI.
  const up = s.bias === "up", past = up ? "trên" : "dưới", before = up ? "dưới" : "trên", tag = `kịch bản ${BIAS[s.bias]}`;
  const zone = L.zone_low && L.zone_high ? `${L.zone_low} đến ${L.zone_high}` : null;
  const lines: string[] = [];
  let none = false;
  if (s.status === "waiting") {
    if (L.trigger && s.bias !== "range") {
      lines.push(`Nếu giá đóng nến ${past} ${L.trigger} (và EMA20 cùng chiều EMA50) thì ${tag} được kích hoạt${zone ? `, vùng tham khảo ${zone}` : ""}${L.invalidation ? `, mức vô hiệu ${L.invalidation}` : ""}.`);
      lines.push("Chưa có vùng vào cụ thể cho tới khi kịch bản được kích hoạt.");
    } else { lines.push("Chưa có vùng đáng theo dõi nên chưa có gợi ý."); none = true; }
  } else if (s.status === "armed" || s.status === "triggered") {
    if (s.status === "armed" && L.trigger) lines.push(`Nếu nến kế tiếp chạm lại vùng${zone ? ` ${zone}` : ""} rồi đóng ${past} ${L.trigger} thì ${tag} được xác nhận.`);
    if (s.status === "triggered") lines.push(`${tag[0]!.toUpperCase()}${tag.slice(1)} đang ở trạng thái đã kích hoạt${L.targets?.length ? `; mốc mục tiêu tham khảo ${L.targets.join(", ")}` : ""}.`);
    if (L.invalidation) lines.push(`Nếu giá đóng nến ${before} ${L.invalidation} thì ${tag} mất hiệu lực.`);
    if (s.idea) lines.push(...ideaLines(s.idea));
    else lines.push("Chưa đủ điều kiện nêu vùng tham khảo cụ thể (thiếu mục tiêu hoặc R:R sau phí dưới ngưỡng của engine).");
  } else { lines.push(s.status === "invalidated" ? "Kịch bản này đã bị vô hiệu nên không có gợi ý cho vùng này." : "Kịch bản này đã hết hạn nên không có gợi ý cho vùng này."); none = true; }
  out.push({ kind: "hint", title: HINT_TITLE, lines, none, footer: FOOTER });
  return out;
}

function ideaLines(i: Idea): string[] {
  const side = i.side === "buy" ? "mua" : "bán";
  return [
    `Nếu kịch bản còn hiệu lực, vùng tham khảo phía ${side} là ${i.entry_low} đến ${i.entry_high}, mức dừng tham khảo ${i.stop}, mục tiêu tham khảo ${i.targets.join(", ")}.`,
    `R:R hình học ${i.rr} (${i.fee_assumption}).`,
  ];
}

/** Toàn bộ chữ của một câu trả lời, để quét từ cấm. */
export function answerText(blocks: AnswerBlock[]): string {
  return blocks.map((b) => b.kind === "facts" ? [b.title, ...b.rows.flat()].join(" ") : b.kind === "hint" ? [b.title, ...b.lines, b.footer].join(" ") : b.text).join("\n");
}
export const findBanned = (text: string): string[] => { const t = text.toLowerCase().replace(/\s+/g, " "); return BANNED.filter((w) => t.includes(w)); };
