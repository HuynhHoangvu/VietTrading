"use client";
import { Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { isDemoAccount, useAccount } from "@/lib/account";
import { useDemoAction, useFundStatus } from "@/lib/api/hooks";
import { fundView } from "@/lib/demo/fund";
import { friendly } from "@/lib/api/problem";
import { denyReason } from "@/lib/permissions";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { useRef } from "react";
import { ResetDemo } from "./reset-demo";
import { tr } from "@/i18n/runtime";

/** "Nhận tiền ảo": cấp tiền demo từ quỹ demo (bút toán kép ở máy chủ). Một Idempotency-Key cho một lần bấm, bấm lặp dùng lại khoá. */
export function FundButton({ variant = "primary", size, className }: { variant?: "primary" | "outline"; size?: "default" | "sm"; className?: string }) {
  const { account, role } = useAccount();
  const toast = useToast();
  const op = useRef(new IdempotentOp());
  const m = useDemoAction("fund", account?.id ?? 0);
  const fv = fundView(useFundStatus(account?.id).data);
  const why = denyReason(role, "portal.demo") ?? (!account ? tr("ui.account.fundButton.chuaCoTaiKhoan") : !isDemoAccount(account) ? tr("ui.account.fundButton.chiTaiKhoanDemo") : null);
  const go = () => {
    if (fv?.reached) return;
    const key = op.current.keyFor({ account: account!.id });
    m.mutate({ key }, {
      onSuccess: () => { op.current.settle(); toast({ title: tr("ui.account.fundButton.daNhanTienAo"), description: tr("ui.account.fundButton.soDuDemoDa") }); },
      onError: (e) => { op.current.settle(e); toast({ title: tr("ui.account.fundButton.chuaNhanDuocTien"), description: friendly(e).message, tone: "error" }); },
    });
  };
  return (
    <div className={className}>
      <Button variant={variant} size={size} onClick={go} loading={m.isPending} disabled={!!why || !!fv?.reached} aria-describedby={why ? "fund-why" : undefined}><Gift className="size-4" aria-hidden />{tr("ui.account.fundButton.nhanTienAo")}</Button>
      {why && <p id="fund-why" className="mt-1 text-xs text-muted">{why}</p>}
      {!why && fv && (
        <div className="mt-2" data-testid="fund-status" data-reached={fv.reached}>
          <p className="text-xs font-medium tabular-nums">{fv.label}</p>
          <div role="progressbar" aria-label={tr("ui.account.fundButton.tienAoDaNhan")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fv.pct)} className="mt-1 h-1.5 rounded-full bg-bg-alt ring-1 ring-line"><div className={`h-full rounded-full ${fv.reached ? "bg-ref" : "bg-brand"}`} style={{ width: `${fv.pct}%` }} /></div>
          <p id="fund-why" className="mt-1 text-xs text-muted">{fv.hint}</p>
          <ResetDemo />
        </div>
      )}
    </div>
  );
}
