import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import vi from "../../messages/vi.json";

type Tree = { [k: string]: string | Tree };
const flat = (o: Tree, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [`${p}${k}`] : flat(v, `${p}${k}.`)));
const leaves = (o: Tree, p = ""): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[`${p}${k}`, v] as [string, string]] : leaves(v, `${p}${k}.`)));

describe("khoá dịch vi/en", () => {
  it("hai ngôn ngữ có đúng cùng tập khoá", () => {
    const a = new Set(flat(vi)), b = new Set(flat(en));
    expect([...a].filter((k) => !b.has(k)), "thiếu trong en").toEqual([]);
    expect([...b].filter((k) => !a.has(k)), "thiếu trong vi").toEqual([]);
  });
  it("không có chuỗi rỗng", () => {
    for (const [name, m] of [["vi", vi], ["en", en]] as const) expect(leaves(m).filter(([, v]) => !v.trim()).map(([k]) => `${name}:${k}`)).toEqual([]);
  });
  it("tham số {x} giống nhau giữa hai bản", () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
    const e = new Map(leaves(en));
    expect(leaves(vi).filter(([k, v]) => ph(v) !== ph(e.get(k) ?? "")).map(([k]) => k)).toEqual([]);
  });

  /** Quét mã nguồn: mọi khoá viết thẳng ("ui.x.y") phải có trong vi.json; mọi khoá ui.* phải còn được dùng. Khoá ghép bằng mẫu `ui.a.${x}` được tính theo tiền tố. */
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) ? [p] : []; });
  const src = walk("src").map((f) => readFileSync(f, "utf8")).join("\n");
  const NS = "(?:ui|nav|perm|error|role|language|shell)";
  const used = new Set([...src.matchAll(new RegExp(`["'\`](${NS}\\.[\\w.-]*[\\w-])["'\`]`, "g"))].map((m) => m[1]!));
  const prefixes = [...src.matchAll(new RegExp(`\`(${NS}\\.[\\w.-]*)\\$\\{`, "g"))].map((m) => m[1]!);
  const have = new Set(flat(vi));
  const hasPrefix = (k: string) => [...have].some((h) => h.startsWith(`${k}.`));
  it("khoá viết trong mã đều có trong vi.json", () => {
    expect(used.size, "regex quét phải bắt được khoá").toBeGreaterThan(500);
    expect([...used].filter((k) => !have.has(k) && !hasPrefix(k))).toEqual([]);
  });
  it("không còn khoá ui.* mồ côi", () => {
    expect([...have].filter((k) => k.startsWith("ui.") && !used.has(k) && !prefixes.some((p) => k.startsWith(p)))).toEqual([]);
  });
});
