import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast } from "./contrast";
import { THEME_COLOR } from "./theme-color";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Đọc `--khoá: giá trị;` trong khối CSS (bỏ chú thích). */
function parse(file: string): Record<string, string> {
  const body = read(file).replace(/\/\*[\s\S]*?\*\//g, "").split("{")[1]!.split("}")[0]!;
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}
const light = parse("src/styles/tokens.light.css"), dark = parse("src/styles/tokens.dark.css");
const modes = { sáng: light, tối: dark } as const;

describe("contrast helper", () => {
  it("đen/trắng = 21, cùng màu = 1", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  });
});

describe("hai bộ token", () => {
  it("cùng danh sách khoá (trừ color-scheme)", () => expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort()));
  it("mọi giá trị là hex 6 hoặc 8 số", () => { for (const t of [light, dark]) for (const [k, v] of Object.entries(t)) if (k !== "--color-scheme") expect(v, k).toMatch(/^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/); });
  it("theme-color của trình duyệt bằng --bg", () => { expect(THEME_COLOR.dark.toLowerCase()).toBe(dark["--bg"]!.toLowerCase()); expect(THEME_COLOR.light.toLowerCase()).toBe(light["--bg"]!.toLowerCase()); });
  it("globals.css ánh xạ mọi token màu sang lớp Tailwind", () => {
    const css = read("src/styles/globals.css");
    for (const k of Object.keys(light)) if (k !== "--color-scheme" && !k.startsWith("--series-")) expect(css, k).toContain(`var(${k})`);
  });
});

for (const [name, t] of Object.entries(modes)) {
  describe(`tương phản AA chế độ ${name}`, () => {
    const g = (k: string) => t[`--${k}`]!;
    const text: [string, string, string][] = [
      ["text/bg", "text", "bg"], ["text/bg-alt", "text", "bg-alt"], ["text-muted/bg", "text-muted", "bg"], ["text-muted/bg-alt", "text-muted", "bg-alt"],
      ["on-brand/brand", "on-brand", "brand"], ["on-brand/brand-dark", "on-brand", "brand-dark"],
      ["brand-text/bg", "brand-text", "bg"], ["brand-text/bg-alt", "brand-text", "bg-alt"], ["brand-text/brand-soft", "brand-text", "brand-soft"],
      ["text/brand-soft", "text", "brand-soft"],
      ["up/bg", "up", "bg"], ["up/bg-alt", "up", "bg-alt"], ["down/bg", "down", "bg"], ["down/bg-alt", "down", "bg-alt"], ["ref/bg", "ref", "bg"], ["ref/bg-alt", "ref", "bg-alt"],
      ["on-warn/warn (thanh DEMO)", "on-warn", "warn"],
      ["bg/up (nút Mua)", "bg", "up"], ["bg/down (nút Bán)", "bg", "down"],
      ["text/book-up", "text", "book-up"], ["text/book-down", "text", "book-down"], ["up/book-up", "up", "book-up"], ["down/book-down", "down", "book-down"],
    ];
    for (const [label, f, b] of text) it(`${label} >= 4.5`, () => expect(contrast(g(f), g(b))).toBeGreaterThanOrEqual(4.5));
    it("màu đường chỉ báo (đồ hoạ) tương phản với nền >= 3", () => { for (let i = 1; i <= 8; i++) expect(contrast(g(`series-${i}`), g("bg")), `series-${i}`).toBeGreaterThanOrEqual(3); });
  });
}

/** (Bỏ qua src/app/dev: trang spike so sánh thư viện biểu đồ, không phải sản phẩm.) Không được có mã màu cứng hoặc lớp màu Tailwind cố định ngoài file token: mọi màu phải qua token để đổi sáng/tối đồng bộ. */
describe("không có màu cứng ngoài token", () => {
  const SKIP = new Set(["schema.d.ts", "theme-color.ts"]);
  function walk(dir: string, out: string[] = []): string[] {
    for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) { if (!(dir.endsWith("app") && n === "dev")) walk(p, out); } else if (/\.(ts|tsx|css)$/.test(n) && !/\.test\.tsx?$/.test(n) && !SKIP.has(n) && !/^tokens\.(light|dark)\.css$/.test(n)) out.push(p); }
    return out;
  }
  const files = walk(join(root, "src"));
  const HEX = /#[0-9a-fA-F]{3,8}\b/, FN = /\b(?:rgba?|hsla?|oklch)\(/;
  const TW = /\b(?:bg|text|border|ring|fill|stroke|divide|from|to|via|outline|shadow|accent|caret|decoration)-(?:black|white|red|green|blue|amber|yellow|orange|gray|slate|zinc|neutral|stone|emerald|rose|lime|teal|cyan|sky|indigo|violet|purple|fuchsia|pink)(?:-\d{2,3})?\b/;
  const clean = (l: string) => l.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "");
  it("quét được file nguồn", () => expect(files.length).toBeGreaterThan(30));
  for (const [name, re] of [["mã hex", HEX], ["rgb/hsl", FN], ["lớp màu Tailwind cố định", TW]] as const) {
    it(`không có ${name}`, () => {
      const bad: string[] = [];
      for (const f of files) read(f.slice(root.length + 1)).split("\n").forEach((l, i) => { if (re.test(clean(l)) && !l.includes("color-scheme")) bad.push(`${f.slice(root.length + 5)}:${i + 1}: ${l.trim().slice(0, 100)}`); });
      expect(bad).toEqual([]);
    });
  }
});
