import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "./handlers";
import { MOCK_SIG, settleFake } from "./payments";

let n = 0;
const call = (who: string, path: string, method = "GET", body?: unknown, key?: string) => mockFetch(new Request(`http://x/v1${path}`, { method, headers: { authorization: `Bearer mock.${who}.1`, "content-type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) }, body: body ? JSON.stringify(body) : undefined }));
const create = (amount: string, key = `k-${++n}`, account_id = 2001, who = "client2") => call(who, "/payments/vnpay/create", "POST", { account_id, amount_vnd: amount }, key);

describe("mock thanh toán VNPay", () => {
  beforeEach(() => { localStorage.clear(); vi.useRealTimers(); });

  it("cấu hình có nhãn sandbox và tỷ giá", async () => {
    const c = await (await call("client2", "/payments/config")).json();
    expect(c).toMatchObject({ provider: "vnpay", env: "sandbox", vnd_per_usd: "25000", min_vnd: "100000", max_vnd: "100000000" });
    expect(c.notice).toMatch(/sandbox/);
  });
  it("tạo đơn: 201, USD = VND / tỷ giá; cùng khoá trả lại đơn cũ (200), khác nội dung bị từ chối", async () => {
    const r = await create("1500000", "same");
    expect(r.status).toBe(201);
    const d = await r.json();
    expect(d).toMatchObject({ status: "created", amount_vnd: "1500000", amount_usd: "60.00000000", fx_vnd_per_usd: "25000" });
    expect(d.payment_url).toMatch(/^\/dev\/fake-vnpay\?txn_ref=/);
    const again = await create("1500000", "same");
    expect(again.status).toBe(200); expect((await again.json()).id).toBe(d.id);
    expect((await create("2000000", "same")).status).toBe(422);
    expect(((await (await call("client2", "/payments")).json()) as { items: unknown[] }).items).toHaveLength(1);
  });
  it("số tiền ngoài giới hạn: 422 payment_amount_out_of_range", async () => {
    for (const a of ["99999", "100000001", "150000.5"]) { const r = await create(a); expect(r.status).toBe(422); expect((await r.json()).code).toBe("payment_amount_out_of_range"); }
  });
  it("tài khoản demo hoặc khách không có tài khoản live: 403 account_not_live", async () => {
    for (const r of [await create("200000", undefined, 1004), await create("200000", undefined, 2001, "client")]) { expect(r.status).toBe(403); expect((await r.json()).code).toBe("account_not_live"); }
  });
  it("return: chữ ký sai thì signature_valid=false; đúng thì trả payment_id nhưng chưa cộng tiền", async () => {
    const d = await (await create("200000")).json(), ref = new URL(d.payment_url, "http://x").searchParams.get("txn_ref")!;
    const bad = await (await call("client2", `/payments/vnpay/return?vnp_TxnRef=${ref}&vnp_SecureHash=sai`)).json();
    expect(bad.signature_valid).toBe(false);
    const ok = await (await call("client2", `/payments/vnpay/return?vnp_TxnRef=${ref}&vnp_SecureHash=${MOCK_SIG}`)).json();
    expect(ok).toMatchObject({ signature_valid: true, payment_id: d.id, status: "created" });
    expect(((await (await call("client2", "/ledger/balance?account_id=2001")).json()) as { balance: string }).balance).toBe("0.00");
  });
  it("thanh toán thành công có độ trễ rồi mới ghi sổ; thất bại và hết hạn thì số dư không đổi", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); // mockFetch dùng setTimeout thật, chỉ giả đồng hồ Date
    const t0 = Date.now(), ids: number[] = [];
    for (const [amt, outcome] of [["500000", "paid"], ["300000", "failed"], ["300000", "expired"]] as const) {
      const d = await (await create(amt)).json(); ids.push(d.id);
      expect(settleFake(new URL(d.payment_url, "http://x").searchParams.get("txn_ref")!, outcome)).toBe(true);
    }
    const st = async (id: number) => (await (await call("client2", `/payments/${id}`)).json()).status;
    expect(await st(ids[0]!)).toBe("created");
    expect(await st(ids[1]!)).toBe("failed"); expect(await st(ids[2]!)).toBe("expired");
    vi.setSystemTime(t0 + 3500);
    expect(await st(ids[0]!)).toBe("paid");
    expect(((await (await call("client2", "/ledger/balance?account_id=2001")).json()) as { balance: string }).balance).toBe("20.00");
    expect(((await (await call("client2", "/ledger/entries?account_id=2001")).json()) as { items: { kind: string }[] }).items).toHaveLength(1);
  });
  it("đơn tự hết hạn sau 15 phút nếu cổng không báo gì", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const d = await (await create("200000")).json();
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect((await (await call("client2", `/payments/${d.id}`)).json()).status).toBe("expired");
  });
  it("khách khác không thấy đơn", async () => {
    const d = await (await create("200000")).json();
    expect((await call("client", `/payments/${d.id}`)).status).toBe(404);
  });
});
