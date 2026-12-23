"use client";
import { Hint } from "@/components/ui/hint";
import { useRef, useState } from "react";
import { AccountCard } from "@/features/account/summary-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NumberField } from "@/components/ui/number-field";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { LivePanel } from "@/features/payments/live-panel";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { accountMode, isLiveAccount, useAccount } from "@/lib/account";
import { useCreateFunding, useFunding, useLedger } from "@/lib/api/hooks";
import { friendly } from "@/lib/api/problem";
import type { components } from "@/lib/api/schema";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { dec } from "@/lib/money";
import { denyReason } from "@/lib/permissions";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { pnlClass } from "@/features/account/summary-card";

const STATUS: Record<components["schemas"]["FundingStatus"], [string, "warn" | "up" | "down" | "neutral"]> = { pending: ["Chờ duyệt", "warn"], approved: ["Đã duyệt", "up"], completed: ["Hoàn tất", "up"], rejected: ["Bị từ chối", "down"], cancelled: ["Đã huỷ", "neutral"] };
const KIND_LABEL: Record<string, string> = { deposit: "Nạp", withdrawal: "Rút", pnl_settle: "Chốt lãi/lỗ", fee: "Phí", commission_payout: "Hoa hồng", adjustment: "Điều chỉnh" };

export default function Wallet() {
  const { account, accounts, role, setAccountId } = useAccount();
  const why = denyReason(role, "portal.wallet");
  if (why) return <div className="p-4"><p role="alert" className="rounded-md border border-line p-4 text-sm">{why}</p></div>;
  const live = isLiveAccount(account), hasLive = accounts.some(isLiveAccount) && accounts.some((a) => !isLiveAccount(a));  // chỉ có một loại tài khoản thì không cần chuyển
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 md:p-6">
      <h1 className="text-xl font-bold">{live ? "Ví Live (thanh toán thử nghiệm)" : "Ví demo"}</h1>
      {hasLive && (
        <Tabs value={accountMode(account)} onValueChange={(m) => { const a = accounts.find((x) => accountMode(x) === m); if (a) setAccountId(a.id); }}>
          <TabsList aria-label="Loại tài khoản"><TabsTrigger value="demo">Demo</TabsTrigger><TabsTrigger value="live">Live</TabsTrigger></TabsList>
        </Tabs>
      )}
      {live ? <LivePanel /> : <AccountCard title={`Tài khoản demo #${account?.id ?? ""}`} />}
      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <FundingForm live={live} />
        <Card><h2 className="mb-3 text-sm font-semibold">Yêu cầu nạp/rút</h2><Requests /></Card>
      </div>
      <Card><h2 className="mb-3 text-sm font-semibold">Sao kê</h2><Statement /></Card>
    </div>
  );
}

function FundingForm({ live }: { live: boolean }) {
  const { account } = useAccount(), toast = useToast();
  const [kind0, setKind] = useState<"deposit" | "withdrawal">("deposit"), [amount, setAmount] = useState("");
  const op = useRef(new IdempotentOp());
  const m = useCreateFunding(account?.id ?? 0);
  const kind = live ? "withdrawal" : kind0; // tài khoản Live nạp qua cổng, chỉ tạo yêu cầu rút ở đây
  const amt = dec(amount), bad = !amt || amt.lte(0);
  const submit = () => {
    const body = { account_id: account!.id, kind, amount: amt!.toFixed(2) };
    m.mutate({ body, key: op.current.keyFor(body) }, {
      onSuccess: () => { op.current.settle(); setAmount(""); toast({ title: "Đã gửi yêu cầu", description: "Nhân viên sẽ duyệt. Đây là tiền ảo." }); },
      onError: (e) => { op.current.settle(e); toast({ title: "Chưa gửi được yêu cầu", description: friendly(e).message, tone: "error" }); },
    });
  };
  const fe = friendly(m.error).fields;
  return (
    <Card>
      <h2 className="mb-1 text-sm font-semibold">{live ? "Tạo yêu cầu rút tiền" : "Tạo yêu cầu nạp/rút tiền ảo"} <Hint text="Yêu cầu đi vào hàng đợi, nhân viên duyệt rồi mới ghi sổ. Khoản lớn cần hai người duyệt." /></h2>
      <p className="mb-3 text-xs text-muted">{live ? "Có nhân viên duyệt, ghi sổ kép. Sandbox không chi tiền thật. Nạp tiền dùng nút Nạp tiền ở trên." : "Có nhân viên duyệt, ghi sổ kép. Chỉ là tiền mô phỏng, không có giao dịch tiền thật."}</p>
      {!live && <div role="radiogroup" aria-label="Loại yêu cầu" className="mb-3 grid grid-cols-2 gap-1 rounded-md bg-bg-alt p-1">
        {(["deposit", "withdrawal"] as const).map((k) => <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={`min-h-11 rounded text-sm font-medium md:min-h-9 ${kind === k ? "bg-bg text-brand-text shadow-sm ring-1 ring-line" : "text-muted"}`}>{k === "deposit" ? "Nạp" : "Rút"}</button>)}
      </div>}
      <NumberField id="funding-amount" label="Số tiền (USD)" value={amount} onChange={setAmount} step="100" min="100" error={fe.amount} placeholder="0.00" />
      <Button className="mt-3 w-full" onClick={submit} loading={m.isPending} disabled={bad || !account}>Gửi yêu cầu {kind === "deposit" ? "nạp" : "rút"}</Button>
      {bad && <p className="mt-1 text-xs text-muted">Nhập số tiền lớn hơn 0 để gửi.</p>}
    </Card>
  );
}

function Requests() {
  const q = useFunding();
  return <QueryView q={q} empty={{ when: (d) => d.items.length === 0, title: "Chưa có yêu cầu nào", hint: "Yêu cầu nạp/rút của bạn sẽ hiện ở đây cùng trạng thái." }} render={(d) => (
    <ul className="divide-y divide-line">
      {d.items.map((f) => { const [label, tone] = STATUS[f.status]; return (
        <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <div><p className="font-medium">{f.kind === "deposit" ? "Nạp" : "Rút"} {fmtMoney(f.amount, f.currency ?? "USD")}</p><p className="text-xs text-muted">{fmtDateTime(f.requested_at)}{f.decided_by_name ? ` · ${f.decided_by_name}` : ""}</p>{f.reject_reason && <p className="text-xs text-down">Lý do từ chối: {f.reject_reason}</p>}</div>
          <Badge tone={tone}>{label}</Badge>
        </li>); })}
    </ul>
  )} />;
}

function Statement() {
  const { account } = useAccount();
  const q = useLedger(account?.id), live = isLiveAccount(account);
  return <QueryView q={q} empty={{ when: (d) => d.items.length === 0, title: "Chưa có bút toán", hint: live ? "Bút toán nạp tiền sẽ hiện ở đây sau khi đơn nạp được xác nhận." : "Bấm Nhận tiền ảo ở trên để có số dư demo." }} render={(d) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-2 font-medium">Thời gian</th><th className="pr-2 font-medium">Loại</th><th className="pr-2 font-medium">Mô tả</th><th className="text-right font-medium">Số tiền</th></tr></thead>
        <tbody className="divide-y divide-line">
          {d.items.map((e) => <tr key={e.id}><td className="whitespace-nowrap py-2 pr-2 text-xs text-muted">{fmtDateTime(e.created_at)}</td><td className="pr-2">{KIND_LABEL[e.kind] ?? e.kind}</td><td className="pr-2 text-muted">{e.description}</td><td className={`text-right tabular-nums ${pnlClass(e.amount)}`}>{fmtMoney(e.amount)}</td></tr>)}
        </tbody>
      </table>
    </div>
  )} />;
}
