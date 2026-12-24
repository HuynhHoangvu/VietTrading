import type { Adjustment, Finding, Overview, Tx, TxDetail, TxEntry, TxKind } from "@/lib/api/finance";
import type { S } from "./data";

/** Dữ liệu giả cho /finance/* (Pha 7), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Bắt chước services/api/finance:
 *  điều chỉnh chỉ thành bút toán cân bằng khi người khác người tạo duyệt, không cho số dư âm, số dư lấy từ cộng các dòng sổ cái. */
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const entries = new Map<number, TxEntry[]>();
const txs: (Omit<Tx, "entries" | "volume" | "currency"> & { key: string })[] = [];
let tid = 0, eid = 0, aid = 0;
const post = (kind: TxKind, desc: string, lines: [string, number | null, string][], created_by: number | null, hoursAgo = 0, key = `mock:${tid + 1}`) => {
  const id = ++tid;
  txs.push({ id, kind, ref_type: null, ref_id: null, description: desc, created_by, created_at: ago(hoursAgo), key });
  entries.set(id, lines.map(([k, owner, amount]) => ({ id: ++eid, account_id: 0, account_kind: k, owner_user_id: owner, owner_email: owner ? `user${owner}@example.com` : null, amount, currency: "USD" })));
  return id;
};
post("deposit", "Nạp 1.000 USD", [["client_cash", 1, "1000.00000000"], ["platform_clearing", null, "-1000.00000000"]], 2, 30);
post("fee", "Phí lệnh XAU-USD", [["client_cash", 1, "-12.50000000"], ["platform_fees", null, "12.50000000"]], null, 20);
post("commission_payout", "Chi kỳ hoa hồng", [["platform_fees", null, "-5.00000000"], ["ib_wallet", 3, "5.00000000"]], 2, 10);
const adjustments: Adjustment[] = [];
const sum = (k: string) => [...entries.values()].flat().filter((e) => e.account_kind === k).reduce((s, e) => s + Number(e.amount), 0);
const f8 = (n: number) => n.toFixed(8);
const balanceOf = (owner: number, kind: string) => [...entries.values()].flat().filter((e) => e.owner_user_id === owner && e.account_kind === kind).reduce((s, e) => s + Number(e.amount), 0);
const KINDS = ["client_cash", "ib_wallet", "platform_clearing", "platform_fees", "platform_pnl"];

export function handleFinance(path: string, m: string, q: URLSearchParams, body: Record<string, unknown> | null, x: { role: string; me: number; json: Res; prob: Prob }): Response | null {
  if (!path.startsWith("/finance/")) return null;
  const { role, me, json, prob } = x;
  if (role !== "manager" && role !== "admin") return prob(403, "Không đủ quyền", "forbidden_role");
  let r: RegExpExecArray | null;
  if (path === "/finance/overview" && m === "GET") {
    const o: Overview = {
      trial_balance: KINDS.filter((k) => entries.size && [...entries.values()].flat().some((e) => e.account_kind === k)).map((k) => ({ kind: k, currency: "USD", accounts: new Set([...entries.values()].flat().filter((e) => e.account_kind === k).map((e) => e.owner_user_id)).size, balance: f8(sum(k)) })),
      zero_sum_broken: {}, transactions: txs.length, unbalanced: 0, pending_adjustments: adjustments.filter((a) => a.status === "pending").length,
    };
    return json(200, o);
  }
  if (path === "/finance/transactions" && m === "GET") {
    const kind = q.get("kind");
    const list: Tx[] = txs.filter((t) => !kind || t.kind === kind).reverse().map((t) => ({ ...t, entries: entries.get(t.id)!.length, volume: f8(entries.get(t.id)!.reduce((s, e) => s + Math.max(Number(e.amount), 0), 0)), currency: "USD" }));
    return json(200, list);
  }
  if ((r = /^\/finance\/transactions\/(\d+)$/.exec(path)) && m === "GET") {
    const t = txs.find((i) => i.id === +r![1]!); if (!t) return prob(404, "Không có bút toán", "not_found");
    const d: TxDetail = { ...t, idempotency_key: t.key, entries: entries.get(t.id)! };
    return json(200, d);
  }
  if (path === "/finance/reconciliation" && m === "GET") { const findings: Finding[] = []; return json(200, { ok: true, findings }); }
  if (path === "/finance/adjustments" && m === "GET") return json(200, [...adjustments].reverse());
  if (path === "/finance/adjustments" && m === "POST") {
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount === 0) return prob(422, "Số tiền phải khác 0", "validation_error");
    adjustments.push({ id: ++aid, user_id: Number(body?.user_id), email: `user${body?.user_id}@example.com`, target_kind: body?.target_kind as Adjustment["target_kind"], counter_kind: body?.counter_kind as Adjustment["counter_kind"], currency: "USD", amount: f8(amount), reason: String(body?.reason ?? ""), status: "pending", requested_by: me, requested_at: new Date().toISOString(), decided_by: null, decided_at: null, reject_reason: null, ledger_transaction_id: null });
    return json(201, { id: aid, status: "pending" });
  }
  if ((r = /^\/finance\/adjustments\/(\d+)\/decision$/.exec(path)) && m === "POST") {
    const a = adjustments.find((i) => i.id === +r![1]!); if (!a) return prob(404, "Không có yêu cầu", "not_found");
    if (a.status !== "pending") return prob(409, "Yêu cầu đã được xử lý", "adjustment_not_pending");
    if (a.requested_by === me) return prob(403, "Người tạo không tự duyệt", "self_approval_forbidden");
    if (body?.decision === "reject") {
      if (!body.reject_reason) return prob(422, "Từ chối cần lý do", "validation_error");
      Object.assign(a, { status: "rejected", decided_by: me, decided_at: new Date().toISOString(), reject_reason: String(body.reject_reason) });
      return json(200, { id: a.id, status: "rejected", ledger_transaction_id: null });
    }
    const amt = Number(a.amount);
    if (amt < 0 && balanceOf(a.user_id, a.target_kind) + amt < 0) return prob(422, "Điều chỉnh làm số dư âm", "insufficient_balance");
    const t = post("adjustment", a.reason, [[a.target_kind, a.user_id, f8(amt)], [a.counter_kind, null, f8(-amt)]], me);
    Object.assign(a, { status: "posted", decided_by: me, decided_at: new Date().toISOString(), ledger_transaction_id: t });
    return json(200, { id: a.id, status: "posted", ledger_transaction_id: t });
  }
  return null;
}
