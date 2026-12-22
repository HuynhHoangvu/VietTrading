import { describe, expect, it } from "vitest";
import { previewOrder } from "./preview";
import { dec } from "@/lib/money";
import type { components } from "@/lib/api/schema";

const ins = { id: 1, symbol: "XAU-USD", name: "Vàng", grp: "metal", contract_size: "100", tick_size: "0.01", qty_step: "0.01", min_qty: "0.01", max_qty: "50", margin_rate: "0.01", maintenance_rate: "0.005", commission_per_lot: "3", status: "active" } as components["schemas"]["Instrument"];
const acct = { account_id: 1, currency: "USD", balance: "10000", equity: "10000", margin_used: "0", free_margin: "10000", stop_out_level: "50" } as components["schemas"]["AccountSummary"];

describe("previewOrder", () => {
  it("0.5 lot @2000: giá trị 0.5*100*2000=100000, ký quỹ 1% = 1000, phí 0.5*3=1.5, còn 10000-1000-1.5=8998.5", () => {
    const p = previewOrder(ins, acct, "buy", "0.5", dec("2000"));
    expect(p).toMatchObject({ ok: true, notional: "100000.00", margin: "1000.00", fee: "1.50", freeAfter: "8998.50" });
  });
  it("giá cháy mua: cần lỗ = 50%*1000 - (10000-1.5) = -9498.5 (âm = lỗ); giá = 2000 - 9498.5/(0.5*100) = 1810.03", () => {
    expect(previewOrder(ins, acct, "buy", "0.5", dec("2000")).liquidation).toBe("1810.03");
  });
  it("giá cháy bán nằm phía trên giá vào: 2000 + 189.97 = 2189.97", () => {
    expect(previewOrder(ins, acct, "sell", "0.5", dec("2000")).liquidation).toBe("2189.97");
  });
  it("sai bước, quá lớn, thiếu ký quỹ -> không ok kèm lý do", () => {
    expect(previewOrder(ins, acct, "buy", "0.005", dec("2000")).problems.join()).toMatch(/tối thiểu/);
    expect(previewOrder(ins, acct, "buy", "0.015", dec("2000")).problems.join()).toMatch(/bội/);
    expect(previewOrder(ins, acct, "buy", "60", dec("2000")).problems.join()).toMatch(/tối đa/);
    const poor = { ...acct, free_margin: "500", equity: "500" };
    const p = previewOrder(ins, poor, "buy", "0.5", dec("2000"));
    expect(p.ok).toBe(false); expect(p.problems.join()).toMatch(/ký quỹ/);
  });
  it("khối lượng rỗng/âm, thiếu giá", () => {
    expect(previewOrder(ins, acct, "buy", "", dec("2000")).ok).toBe(false);
    expect(previewOrder(ins, acct, "buy", "-1", dec("2000")).ok).toBe(false);
    expect(previewOrder(ins, acct, "buy", "1", null).margin).toBeNull();
  });
});
