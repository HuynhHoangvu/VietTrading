import { describe, expect, it } from "vitest";
import { Decimal } from "@/lib/money";
import { defaultUnit, fromContracts, notionalUsd, toContracts, unitOptions, unitStep } from "./units";

const btc = { symbol: "BTC-USDT-SWAP", underlying: "BTC-USDT", grp: "crypto", contract_size: "0.01", qty_step: "0.01" } as const;
const btcDated = { symbol: "BTC-USD-261225", underlying: "BTC-USD", grp: "crypto", contract_size: "1", qty_step: "0.01" } as const;
const gold = { symbol: "XAU-USD", underlying: "XAU-USD", grp: "metal", contract_size: "100", qty_step: "0.01" } as const;
const aapl = { symbol: "AAPL-USDT-SWAP", underlying: "AAPL-USDT", grp: "equity", contract_size: "1", qty_step: "0.01" } as const;
const P = (v: string) => new Decimal(v);

describe("đơn vị mặc định và lựa chọn", () => {
  it("crypto, cổ phiếu, chỉ số mua theo USD; vàng dầu theo lot", () => {
    expect(defaultUnit(btc)).toBe("usd"); expect(defaultUnit(aapl)).toBe("usd"); expect(defaultUnit({ grp: "index" })).toBe("usd");
    expect(defaultUnit(gold)).toBe("ct"); expect(defaultUnit({ grp: "energy" })).toBe("ct");
  });
  it("crypto có USD, tên coin, HĐ; vàng chỉ HĐ và USD", () => {
    expect(unitOptions(btc).map((o) => o.label)).toEqual(["USD", "BTC", "HĐ"]);
    expect(unitOptions(aapl).map((o) => o.label)).toEqual(["USD", "AAPL", "HĐ"]);
    expect(unitOptions(gold).map((o) => o.label)).toEqual(["HĐ", "USD"]);
  });
});

describe("toContracts (tính tay)", () => {
  it("BTC perp: 1000 USD ở giá 40000, 1 HĐ = 0.01 BTC = 400 USD, ra 2.5 HĐ", () => expect(toContracts("usd", "1000", btc, P("40000"))).toBe("2.50"));
  it("BTC perp: 0.05 BTC = 5 HĐ", () => expect(toContracts("base", "0.05", btc, null)).toBe("5.00"));
  it("BTC kỳ hạn (1 HĐ = 1 BTC): 500 USD ở giá 43000 làm tròn XUỐNG còn 0.01 HĐ (430 USD), không vượt 500", () => {
    expect(toContracts("usd", "500", btcDated, P("43000"))).toBe("0.01");
    expect(notionalUsd("0.01", btcDated, P("43000"))).toBe("430.00");
  });
  it("số tiền nhỏ hơn 1 bước ra 0 (để phiếu báo dưới tối thiểu)", () => expect(Number(toContracts("usd", "100", btcDated, P("43000")))).toBe(0));
  it("thiếu giá thì không đổi được cho USD", () => expect(toContracts("usd", "100", btc, null)).toBe(""));
  it("đơn vị HĐ giữ nguyên chuỗi khách gõ", () => expect(toContracts("ct", "0.86", gold, P("2000"))).toBe("0.86"));
  it("đầu vào xấu ra rỗng", () => { expect(toContracts("usd", "", btc, P("1"))).toBe(""); expect(toContracts("usd", "-5", btc, P("1"))).toBe(""); expect(toContracts("base", "abc", btc, null)).toBe(""); });
});

describe("fromContracts và bước", () => {
  it("khứ hồi: 2.5 HĐ BTC ở 40000 là 1000 USD và 0.025 BTC", () => {
    expect(fromContracts("usd", "2.5", btc, P("40000"))).toBe("1000");
    expect(fromContracts("base", "2.5", btc, null)).toBe("0.025");
  });
  it("bước: USD là 1, coin là qty_step x contract_size", () => { expect(unitStep("usd", btc)).toBe("1"); expect(unitStep("base", btc)).toBe("0.0001"); expect(unitStep("ct", gold)).toBe("0.01"); });
});

describe("làm tròn khứ hồi không rớt một bước", () => {
  // 0.07 HĐ x 0.01 BTC x 43000.37 = 30.100259 USD. Làm tròn lên 30.11; làm tròn xuống 30.10 thì 30.10/430.0037 = 0.069999... ra 0.06 (sai).
  it("fromContracts(usd) làm tròn lên xu rồi toContracts ra đúng lại 0.07", () => {
    expect(fromContracts("usd", "0.07", btc, P("43000.37"))).toBe("30.11");
    expect(toContracts("usd", "30.11", btc, P("43000.37"))).toBe("0.07");
    expect(toContracts("usd", "30.10", btc, P("43000.37"))).toBe("0.06");
  });
  it("fromContracts(base) chính xác: 3 HĐ vàng OKX (0.001 oz/HĐ) là 0.003 oz", () => {
    const xau = { contract_size: "0.001", qty_step: "1" };
    expect(fromContracts("base", "3", xau, null)).toBe("0.003");
    expect(toContracts("base", "0.003", xau, null)).toBe("3");
  });
});

describe("ngoại hối (fx)", () => {
  const fx = (s: string) => ({ symbol: s, underlying: s, grp: "fx" as never, contract_size: "100000", qty_step: "0.01" });
  it("mặc định theo lot, chỉ một đơn vị lot", () => { expect(defaultUnit({ grp: "fx" as never })).toBe("ct"); expect(unitOptions(fx("EUR-USD")).map((o) => o.label)).toEqual(["lot"]); });
  it("giá trị danh nghĩa USD: EUR-USD 0.5 lot ở 1.10 = 55000; USD-JPY 2 lot = 200000 (không nhân giá yên); EUR-JPY chưa quy đổi được", () => {
    expect(notionalUsd("0.5", fx("EUR-USD"), P("1.10"))).toBe("55000.00");
    expect(notionalUsd("2", fx("USD-JPY"), P("155"))).toBe("200000.00");
    expect(notionalUsd("1", fx("EUR-JPY"), P("165"))).toBeNull();
  });
});
