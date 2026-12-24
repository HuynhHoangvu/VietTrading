import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { answerText, BANNED, buildAnswer, footer, findBanned, hintTitle } from "./answer";
import { downScenario, makeScenario } from "./fixtures";

const noLevels = makeScenario({ status: "waiting", bias: "range", levels: {}, path: [], evidence: [], reason: "Không có vùng đáng theo dõi." });
const noIdea = makeScenario({ status: "armed", idea: null });
const CASES = {
  "waiting up": makeScenario({ status: "waiting" }), "waiting down": downScenario("waiting"), "waiting range, không có vùng": noLevels,
  "armed up": makeScenario({ status: "armed" }), "armed down": downScenario("armed"), "armed up, không có idea": noIdea,
  "triggered up": makeScenario({ status: "triggered" }), "triggered down": downScenario("triggered"),
  invalidated: makeScenario({ status: "invalidated", reason: "Nến đóng dưới 116.4." }), expired: makeScenario({ status: "expired", reason: "Đã chạm mục tiêu đầu." }),
  insufficient_data: makeScenario({ status: "insufficient_data" }), stale_feed: makeScenario({ status: "stale_feed" }),
};

describe("buildAnswer", () => {
  for (const [name, s] of Object.entries(CASES)) {
    it(`${name}: snapshot`, () => expect(answerText(buildAnswer(s))).toMatchSnapshot());
    it(`${name}: khối cuối là Gợi ý tham khảo kèm dòng chân bắt buộc`, () => {
      const b = buildAnswer(s), last = b[b.length - 1]!;
      expect(last.kind).toBe("hint");
      if (last.kind === "hint") { expect(last.title).toBe("Gợi ý tham khảo"); expect(last.title).toBe(hintTitle()); expect(last.footer).toBe(footer()); }
      expect(b.filter((x) => x.kind === "hint")).toHaveLength(1);
    });
    it(`${name}: không có từ cấm`, () => expect(findBanned(answerText(buildAnswer(s)))).toEqual([]));
  }

  it("dòng chân đúng nguyên văn người dùng yêu cầu", () => {
    expect(footer()).toBe("Gợi ý mang tính tham khảo, dựng từ quy tắc cố định trên dữ liệu đã đóng nến. Không phải lời khuyên đầu tư và không có xác suất thắng. Bạn tự quyết định mọi lệnh.");
  });
  it("insufficient_data và stale_feed: nói thẳng, không gợi ý, không mốc giá", () => {
    for (const k of ["insufficient_data", "stale_feed"] as const) {
      const b = buildAnswer(CASES[k]), hint = b[b.length - 1]!;
      expect(hint.kind === "hint" && hint.none).toBe(true);
      expect(b.some((x) => x.kind === "facts")).toBe(false);
      expect(answerText(b)).toContain(k === "stale_feed" ? "Dữ liệu nến đã cũ" : "Không đủ dữ liệu");
      expect(answerText(b)).not.toMatch(/vùng tham khảo \d/);
    }
  });
  it("waiting dùng dạng điều kiện với đúng số của engine", () => {
    const t = answerText(buildAnswer(CASES["waiting up"]));
    expect(t).toContain("Nếu giá đóng nến trên 117.3");
    expect(t).toContain("kịch bản tăng được kích hoạt, vùng tham khảo 116.8 đến 117.3, mức vô hiệu 116.4");
    expect(answerText(buildAnswer(CASES["waiting down"]))).toContain("Nếu giá đóng nến dưới 116.4");
  });
  it("idea: R:R chỉ là hình học kèm giả định phí, không nêu xác suất hay lợi nhuận kỳ vọng ngoài dòng chân", () => {
    const b = buildAnswer(CASES["armed up"]), hint = b[b.length - 1]!;
    expect(hint.kind === "hint" && hint.lines.join(" ")).toContain("R:R hình học 1.82 (Đã trừ phí 0.05%");
    const body = answerText(b.slice(0, -1)) + (hint.kind === "hint" ? hint.lines.join(" ") : "");
    expect(body).not.toMatch(/xác suất|kỳ vọng|tỷ lệ thắng|win/i);
  });
  it("armed/triggered không có idea: nói chưa đủ điều kiện, không bịa vùng vào", () => {
    const t = answerText(buildAnswer(CASES["armed up, không có idea"]));
    expect(t).toContain("Chưa đủ điều kiện nêu vùng tham khảo cụ thể");
    expect(t).not.toContain("mức dừng tham khảo");
  });
  it("từ cấm bị phát hiện (kiểm chứng bộ lọc)", () => {
    for (const w of BANNED) expect(findBanned(`Bạn ${w.toUpperCase()}  ngay`)).toContain(w);
    expect(findBanned("Nếu giá đóng nến trên 117.3 thì kịch bản tăng được kích hoạt")).toEqual([]);
  });
  it("câu chữ do engine sinh ra (scenario.py) không chứa từ cấm", () => {
    const src = readFileSync(path.resolve(process.cwd(), "../services/engine/analysis/scenario.py"), "utf8");
    expect(findBanned(src)).toEqual([]);
  });
  it("phản hồi THẬT của backend webv2plat (BTC-USDT 1h, ghi 22/12/2026): insufficient_data, as_of 0", () => {
    const real = { symbol: "BTC-USDT", timeframe: "1h", as_of: 0, status: "insufficient_data", bias: "range", context: "Chưa có kịch bản: Chỉ có 0 nến liên tục, cần tối thiểu 63 để có EMA50 và pivot (10 trái, 3 phải).", reason: "Chỉ có 0 nến liên tục, cần tối thiểu 63 để có EMA50 và pivot (10 trái, 3 phải).", evidence: [], levels: {}, path: [], idea: null, engine_version: "analysis-1.0.0", input_hash: "48361325856b0ba8ee08288bc5f77ef76fc9534e61bdf40201d88576911a0777" } as const;
    const b = buildAnswer(real as never), t = answerText(b);
    expect(t).toContain("Không đủ dữ liệu để phân tích: Chỉ có 0 nến liên tục"); expect(t).not.toContain("giờ mở"); expect(findBanned(t)).toEqual([]);
    expect(b[b.length - 1]).toMatchObject({ kind: "hint", none: true, footer: footer() });
  });
});
