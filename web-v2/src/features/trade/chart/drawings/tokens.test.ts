import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COLOR_TOKENS } from "./types";

const dir = join(process.cwd(), "src/features/trade/chart");
const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
const source = files(dir).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.ts$|testkit\.ts$/.test(f));

describe("màu của công cụ vẽ và đường nháp chỉ lấy từ token", () => {
  it("không có mã màu cứng (hex, rgb, hsl) trong mã nguồn biểu đồ", () => {
    for (const f of source) expect(readFileSync(f, "utf8"), f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
  });
  it("mọi tên màu lưu trong hình là khoá của cssColors()", () => {
    const keys = readFileSync(join(process.cwd(), "src/lib/theme.ts"), "utf8");
    for (const c of COLOR_TOKENS) expect(keys).toMatch(new RegExp(`\\b${c}:`));
  });
  it("giao diện mới không bo góc lớn (chỉ rounded-sm hoặc không bo)", () => {
    for (const f of source.filter((x) => /drawings|draft-lines/.test(x))) expect(readFileSync(f, "utf8"), f).not.toMatch(/rounded-(md|lg|xl|2xl|3xl|full)\b/);
  });
});
