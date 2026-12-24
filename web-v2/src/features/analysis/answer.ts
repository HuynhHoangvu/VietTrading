import type { components } from "@/lib/api/schema";
import { tr, trMap } from "@/i18n/runtime";

export type Scenario = components["schemas"]["Scenario"];
export type Idea = NonNullable<Scenario["idea"]>;

export const hintTitle = () => tr("ui.analysis.answer.hintTitle");
export const footer = () => tr("ui.analysis.answer.footer");

/** Cụm từ bị cấm trong mọi văn bản do panel tạo ra (so khớp không phân biệt hoa thường, khoảng trắng gộp). Test quét mọi mẫu. */
export const BANNED = ["nên mua", "nên bán", "nên vào", "hãy vào lệnh", "hãy mua", "hãy bán", "chắc chắn", "chắc ăn", "sẽ tăng", "sẽ giảm", "lợi nhuận đảm bảo", "đảm bảo lợi nhuận", "đảm bảo lãi", "cam kết", "100%", "should buy", "should sell", "should enter", "must buy", "must sell", "guaranteed", "sure win", "will rise", "will fall", "will go up", "will go down", "profit guarantee"];

export type AnswerBlock =
  | { kind: "heading"; text: string }
  | { kind: "text"; text: string }
  | { kind: "facts"; title: string; rows: [string, string][] }
  /** Khối cuối. none = true khi không có gợi ý (không đủ dữ liệu, đã vô hiệu...). */
  | { kind: "hint"; title: string; lines: string[]; none: boolean; footer: string };

const BIAS = trMap({ up: "ui.analysis.answer.bias.up", down: "ui.analysis.answer.bias.down", range: "ui.analysis.answer.bias.range" });
export const STATUS_LABEL: Record<Scenario["status"], string> = trMap({
  waiting: "ui.analysis.answer.status.waiting", armed: "ui.analysis.answer.status.armed", triggered: "ui.analysis.answer.status.triggered",
  invalidated: "ui.analysis.answer.status.invalidated", expired: "ui.analysis.answer.status.expired", insufficient_data: "ui.analysis.answer.status.insufficient_data", stale_feed: "ui.analysis.answer.status.stale_feed",
});

/** Giây Unix -> "2026-12-21 08:00 UTC" (không phụ thuộc múi giờ máy). as_of <= 0 (không có nến) -> null. */
export const fmtUtc = (sec: number): string | null => (sec > 0 ? `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : null);

/** Mọi con số lấy nguyên chuỗi từ Scenario, không tính thêm. */
export function buildAnswer(s: Scenario): AnswerBlock[] {
  const L = s.levels ?? {}, when = fmtUtc(s.as_of);
  const out: AnswerBlock[] = [{ kind: "heading", text: tr("ui.analysis.answer.heading", { symbol: s.symbol, tf: s.timeframe, status: STATUS_LABEL[s.status] }) }];
  if (when) out.push({ kind: "text", text: tr("ui.analysis.answer.duaTrenNenDa", { when }) });
  const noData = s.status === "insufficient_data" || s.status === "stale_feed";
  if (noData) {
    out.push({ kind: "text", text: `${s.status === "stale_feed" ? tr("ui.analysis.answer.duLieuNenDa") : tr("ui.analysis.answer.khongDuDuLieu")}: ${s.reason}` });
    out.push({ kind: "hint", title: hintTitle(), lines: [tr("ui.analysis.answer.khongCoGoiY")], none: true, footer: footer() });
    return out;
  }
  out.push({ kind: "text", text: tr("ui.analysis.answer.kichBan", { p1: BIAS[s.bias], context: s.context }) }, { kind: "text", text: s.reason });
  if (s.evidence.length) out.push({ kind: "facts", title: tr("ui.analysis.answer.bangChung"), rows: s.evidence.map((e) => [e.name, e.note ? `${e.value} (${e.note})` : e.value]) });
  const rows: [string, string][] = [];
  if (L.zone_low && L.zone_high) rows.push([tr("ui.analysis.answer.vungThamKhao"), tr("ui.analysis.answer.den", { zone_low: L.zone_low, zone_high: L.zone_high })]);
  if (L.trigger) rows.push([tr("ui.analysis.answer.mucKichHoat"), L.trigger]);
  if (L.invalidation) rows.push([tr("ui.analysis.answer.mucVoHieu"), L.invalidation]);
  if (L.targets?.length) rows.push([tr("ui.analysis.answer.mucTieuThamKhao"), L.targets.join(", ")]);
  if (rows.length) out.push({ kind: "facts", title: tr("ui.analysis.answer.cacMocCuaEngine"), rows });

  // Chiều vượt: kịch bản tăng cần đóng nến TRÊN mốc kích hoạt, kịch bản giảm cần đóng DƯỚI.
  const up = s.bias === "up", past = up ? tr("ui.analysis.answer.tren") : tr("ui.analysis.answer.duoi"), before = up ? tr("ui.analysis.answer.duoi") : tr("ui.analysis.answer.tren"), tag = tr("ui.analysis.answer.kichBan2", { p1: BIAS[s.bias] });
  const zone = L.zone_low && L.zone_high ? tr("ui.analysis.answer.den", { zone_low: L.zone_low, zone_high: L.zone_high }) : null;
  const lines: string[] = [];
  let none = false;
  if (s.status === "waiting") {
    if (L.trigger && s.bias !== "range") {
      lines.push(tr("ui.analysis.answer.waitTrigger", { past, trigger: L.trigger, tag, extra: `${zone ? tr("ui.analysis.answer.zoneSuffix", { zone }) : ""}${L.invalidation ? tr("ui.analysis.answer.invSuffix", { invalidation: L.invalidation }) : ""}` }));
      lines.push(tr("ui.analysis.answer.chuaCoVungVao"));
    } else { lines.push(tr("ui.analysis.answer.chuaCoVungDang")); none = true; }
  } else if (s.status === "armed" || s.status === "triggered") {
    if (s.status === "armed" && L.trigger) lines.push(tr("ui.analysis.answer.armedConfirm", { zone: zone ? ` ${zone}` : "", past, trigger: L.trigger, tag }));
    if (s.status === "triggered") lines.push(tr("ui.analysis.answer.isTriggered", { tag: `${tag[0]!.toUpperCase()}${tag.slice(1)}`, targets: L.targets?.length ? tr("ui.analysis.answer.targetsSuffix", { targets: L.targets.join(", ") }) : "" }));
    if (L.invalidation) lines.push(tr("ui.analysis.answer.neuGiaDongNen", { before, invalidation: L.invalidation, tag }));
    if (s.idea) lines.push(...ideaLines(s.idea));
    else lines.push(tr("ui.analysis.answer.chuaDuDieuKien"));
  } else { lines.push(s.status === "invalidated" ? tr("ui.analysis.answer.kichBanNayDa") : tr("ui.analysis.answer.kichBanNayDa2")); none = true; }
  out.push({ kind: "hint", title: hintTitle(), lines, none, footer: footer() });
  return out;
}

function ideaLines(i: Idea): string[] {
  const side = i.side === "buy" ? tr("ui.analysis.answer.buy") : tr("ui.analysis.answer.ban");
  return [
    tr("ui.analysis.answer.neuKichBanCon", { side, entry_low: i.entry_low, entry_high: i.entry_high, stop: i.stop, p5: i.targets.join(", ") }),
    tr("ui.analysis.answer.rRHinhHoc", { rr: i.rr, fee_assumption: i.fee_assumption }),
  ];
}

/** Toàn bộ chữ của một câu trả lời, để quét từ cấm. */
export function answerText(blocks: AnswerBlock[]): string {
  return blocks.map((b) => b.kind === "facts" ? [b.title, ...b.rows.flat()].join(" ") : b.kind === "hint" ? [b.title, ...b.lines, b.footer].join(" ") : b.text).join("\n");
}
export const findBanned = (text: string): string[] => { const t = text.toLowerCase().replace(/\s+/g, " "); return BANNED.filter((w) => t.includes(w)); };
