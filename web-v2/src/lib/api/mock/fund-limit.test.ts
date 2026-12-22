import { beforeEach, describe, expect, it } from "vitest";
import { mockFetch } from "./handlers";

let n = 0;
const uk = (p: string) => `${p}-${++n}-${Date.now()}`;
const tok = "mock.client.1";
const call = (path: string, method = "GET", body?: unknown, key?: string) => mockFetch(new Request(`http://x/v1${path}`, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) }, body: body ? JSON.stringify(body) : undefined }));
const status = async () => (await call("/demo/fund-status?account_id=1004")).json() as Promise<{ received_total: string; limit: string; remaining: string }>;
const balance = async () => Number(((await (await call("/ledger/balance?account_id=1004")).json()) as { balance: string }).balance);

describe("mock tiền ảo: hạn mức 10.000", () => {
  beforeEach(async () => { localStorage.clear(); await call("/demo/reset-account", "POST", { account_id: 1004 }, uk("reset")); });

  it("sau khi đặt lại, đã nhận 5.000 / 10.000 (không seed 30k)", async () => { expect(await status()).toEqual({ received_total: "5000.00", limit: "10000.00", remaining: "5000.00" }); });

  it("nhận lặp: tổng nhận không vượt 10.000 và lần sau bị từ chối demo_fund_limit_reached (422)", async () => {
    const r1 = await call("/demo/fund-account", "POST", { account_id: 1004 }, uk("k1"));
    expect(r1.status).toBe(201);
    expect((await r1.json()).amount).toBe("5000.00");
    const r2 = await call("/demo/fund-account", "POST", { account_id: 1004 }, uk("k2"));
    expect(r2.status).toBe(422);
    expect((await r2.json()).code).toBe("demo_fund_limit_reached");
    expect(await status()).toEqual({ received_total: "10000.00", limit: "10000.00", remaining: "0.00" });
  });

  it("cùng Idempotency-Key gọi lại không cộng thêm", async () => {
    const a = await balance();
    const same = uk("same");
    await call("/demo/fund-account", "POST", { account_id: 1004 }, same);
    const b = await balance();
    const again = await call("/demo/fund-account", "POST", { account_id: 1004 }, same);
    expect(again.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await balance()).toBe(b);
    expect(b - a).toBe(5000);
  });

  it("đặt lại tài khoản cho nhận lại từ đầu", async () => {
    await call("/demo/fund-account", "POST", { account_id: 1004 }, uk("k1"));
    expect((await status()).remaining).toBe("0.00");
    await call("/demo/reset-account", "POST", { account_id: 1004 }, uk("reset"));
    expect((await status()).remaining).toBe("5000.00");
    expect((await call("/demo/fund-account", "POST", { account_id: 1004 }, uk("k3"))).status).toBe(201);
  });
});
