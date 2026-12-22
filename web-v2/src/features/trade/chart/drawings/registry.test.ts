import { describe, expect, it } from "vitest";
import { getTool, listTools, registerTool, toolsByGroup } from "./registry";
import { fakeCanvas, GEOM, px, sampleDrawing } from "./testkit";

describe("registry công cụ vẽ", () => {
  it("id duy nhất, nhãn không rỗng, có nhóm, số neo hợp lệ", () => {
    const ids = listTools().map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of listTools()) { expect(t.label, t.id).not.toBe(""); expect(t.points, t.id).toBeGreaterThan(0); expect(t.clicks === undefined || t.expand !== undefined, t.id).toBe(true); }
  });
  it("đăng ký trùng id bị từ chối", () => { expect(() => registerTool(listTools()[0]!)).toThrow(/trùng/); });
  it("gom theo nhóm không bỏ sót công cụ nào", () => { expect(toolsByGroup().flatMap((g) => g.tools).length).toBe(listTools().length); });
  it("có đủ 8 công cụ cũ và hai công cụ vị thế", () => {
    for (const id of ["horizontal", "vertical", "trend", "rectangle", "fibonacci", "measure", "channel", "text", "long-position", "short-position"]) expect(getTool(id), id).toBeDefined();
  });

  describe.each(listTools().map((t) => [t.id, t] as const))("%s", (_id, tool) => {
    const d = sampleDrawing(tool);
    it("vẽ không ném lỗi và có gọi vẽ", () => {
      const { ctx, calls } = fakeCanvas();
      expect(() => tool.draw(GEOM, d, ctx)).not.toThrow();
      expect(calls.length).toBeGreaterThan(0);
    });
    it("vẽ hình thiếu neo (đang tạo dở) không ném lỗi", () => {
      const { ctx } = fakeCanvas();
      for (let n = 0; n < d.anchors.length; n++) expect(() => tool.draw(GEOM, { ...d, anchors: d.anchors.slice(0, n) }, ctx)).not.toThrow();
    });
    it("chạm đúng từng neo", () => {
      d.anchors.forEach((a, i) => { const h = tool.hit(GEOM, d, px(a)); expect(h?.kind, `neo ${i}`).toBe("anchor"); if (h?.kind === "anchor") expect(h.index).toBe(i); });
    });
    it("có điểm chạm thân, và ngoài xa trả null", () => {
      const anchorsPx = d.anchors.map(px);
      let body = 0;
      for (let x = 0; x <= 800; x += 3) for (let y = 0; y <= 600; y += 3)
        if (!anchorsPx.some((q) => Math.hypot(q.x - x, q.y - y) < 12) && tool.hit(GEOM, d, { x, y })?.kind === "body") body++;
      expect(body).toBeGreaterThan(0);
      expect(tool.hit(GEOM, d, { x: -500, y: -500 })).toBeNull();
      expect(tool.hit(GEOM, d, { x: 5000, y: 5000 })).toBeNull();
    });
  });
});
