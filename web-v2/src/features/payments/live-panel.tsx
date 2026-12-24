"use client";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { QueryView } from "@/components/ui/states";
import { useAccount } from "@/lib/account";
import { usePaymentConfig, usePayments } from "@/lib/api/payments";
import { useSummary } from "@/lib/api/hooks";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { fmtUsd, fmtVnd, PAYMENT_STATUS } from "@/lib/payments/logic";
import { DepositDialog } from "./deposit-dialog";
import { tr } from "@/i18n/runtime";

export const liveLabel = () => tr("ui.payments.livePanel.label");
export const liveFallbackNotice = () => tr("ui.payments.livePanel.fallbackNotice");

/** Tab Live của ví: nhãn trung thực, số dư, nút nạp và lịch sử đơn nạp. */
export function LivePanel() {
  const { account } = useAccount();
  const cfg = usePaymentConfig(), sum = useSummary(account?.id);
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">{liveLabel()} #{account?.id}</h2>
            <p className="mt-1 text-xs text-muted" data-testid="live-notice">{cfg.data?.notice ?? liveFallbackNotice()}</p>
          </div>
          <DepositDialog />
        </div>
        <div className="mt-3"><p className="text-xs text-muted">{tr("ui.payments.livePanel.soDu")}</p><p className="text-3xl font-bold tabular-nums" data-testid="live-balance">{sum.data ? fmtMoney(sum.data.balance, sum.data.currency) : "—"}</p></div>
      </Card>
      <Card><h2 className="mb-3 text-sm font-semibold">{tr("ui.payments.livePanel.lichSuNapTien")}</h2><PaymentHistory /></Card>
    </div>
  );
}

function PaymentHistory() {
  const q = usePayments();
  return <QueryView q={q} empty={{ when: (d) => d.items.length === 0, title: tr("ui.payments.livePanel.chuaCoDonNap"), hint: tr("ui.payments.livePanel.bamNapTienDe") }} render={(d) => (
    <ul className="divide-y divide-line" data-testid="payment-history">
      {d.items.map((p) => { const s = PAYMENT_STATUS[p.status]; return (
        <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-status={p.status}>
          <div>
            <p className="font-medium tabular-nums">{fmtVnd(p.amount_vnd)} VND <span className="text-muted">· ≈ {fmtUsd(p.amount_usd)} USD</span></p>
            <p className="text-xs text-muted">{tr("ui.payments.livePanel.don", { id: p.id, p2: fmtDateTime(p.created_at) })}</p>
          </div>
          <div className="flex items-center gap-2">
            {p.status === "created" && <Link href={`/wallet/payment-result?id=${p.id}`} className="inline-flex min-h-11 items-center px-1 text-xs text-brand-text underline-offset-2 hover:underline md:min-h-6">{tr("ui.payments.livePanel.xemTrangThai")}</Link>}
            <Badge tone={s.tone}>{s.label}</Badge>
          </div>
        </li>); })}
    </ul>
  )} />;
}
