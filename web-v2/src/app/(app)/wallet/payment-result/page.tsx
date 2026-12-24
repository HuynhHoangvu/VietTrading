"use client";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LoadingState } from "@/components/ui/states";
import { liveFallbackNotice } from "@/features/payments/live-panel";
import { usePaymentConfig, usePaymentPoll, usePaymentReturn } from "@/lib/api/payments";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime } from "@/lib/format";
import { fmtUsd, fmtVnd, POLL_MAX_MS, readResultParams } from "@/lib/payments/logic";
import { tr } from "@/i18n/runtime";

/** Kết quả nạp tiền. Tham số trên URL chỉ cho biết đơn nào; kết luận (đã nạp, thất bại...) luôn lấy từ máy chủ. */
function Result() {
  const sp = useSearchParams(), qc = useQueryClient();
  const { txnRef, id: urlId, vnp } = readResultParams(sp);
  const cfg = usePaymentConfig();
  const ret = usePaymentReturn(vnp, !!txnRef);
  const id = ret.data?.signature_valid ? ret.data.payment_id ?? urlId : txnRef ? null : urlId;
  const [startedAt, setStartedAt] = useState(() => Date.now()), [timedOut, setTimedOut] = useState(false);
  const poll = usePaymentPoll(id, startedAt);
  const p = poll.data, st = p?.status;

  useEffect(() => { setTimedOut(false); const t = setTimeout(() => setTimedOut(true), POLL_MAX_MS); return () => clearTimeout(t); }, [startedAt]);
  useEffect(() => { if (st === "paid" && p) void Promise.all(["summary", "ledger", "payments"].map((k) => qc.invalidateQueries({ queryKey: [k] }))); }, [st, p, qc]);

  const recheck = () => { setStartedAt(Date.now()); void poll.refetch(); if (txnRef) void ret.refetch(); };
  const notice = cfg.data?.notice ?? liveFallbackNotice();
  let body;
  if (!txnRef && !urlId) body = <Info icon="x" title={tr("ui.wallet.paymentResult.page.khongTimThayDon")} text={tr("ui.wallet.paymentResult.page.duongDanThieuMa")} />;
  else if (ret.isError) body = <Info icon="x" title={tr("ui.wallet.paymentResult.page.chuaKiemTraDuoc")} text={friendly(ret.error).message} action={<Button variant="outline" onClick={recheck}>{tr("ui.wallet.paymentResult.page.thuLai")}</Button>} />;
  else if (ret.data && !ret.data.signature_valid) body = <Info icon="x" title={tr("ui.wallet.paymentResult.page.khongXacMinhDuoc")} text={tr("ui.wallet.paymentResult.page.phanHoiTuCong")} />;
  else if (ret.data && !id) body = <Info icon="x" title={tr("ui.wallet.paymentResult.page.khongTimThayDon")} text={tr("ui.wallet.paymentResult.page.heThongKhongCo")} />;
  else if (poll.isError) body = <Info icon="x" title={tr("ui.wallet.paymentResult.page.chuaKiemTraDuoc")} text={friendly(poll.error).message} action={<Button variant="outline" onClick={recheck}>{tr("ui.wallet.paymentResult.page.thuLai")}</Button>} />;
  else if (!p) body = <div role="status" aria-label={tr("ui.wallet.paymentResult.page.dangKiemTra")}><LoadingState rows={2} /></div>;
  else if (st === "paid") body = (
    <Info icon="ok" testid="result-paid" title={tr("ui.wallet.paymentResult.page.daNapThanhCong")} text={tr("ui.wallet.paymentResult.page.daGhiSoUsd", { p1: fmtUsd(p.amount_usd), account_id: p.account_id })}
      lines={[tr("ui.wallet.paymentResult.page.soTienThanhToan", { p1: fmtVnd(p.amount_vnd) }), tr("ui.wallet.paymentResult.page.tyGiaDaChot", { p1: fmtVnd(p.fx_vnd_per_usd) }), p.paid_at ? tr("ui.wallet.paymentResult.page.thoiGian", { p1: fmtDateTime(p.paid_at) }) : ""]} />
  );
  else if (st === "failed") body = <Info icon="x" testid="result-failed" title={tr("ui.wallet.paymentResult.page.thanhToanKhongThanh")} text={tr("ui.wallet.paymentResult.page.donNapChuaDuoc")} />;
  else if (st === "expired") body = <Info icon="x" testid="result-expired" title={tr("ui.wallet.paymentResult.page.donNapDaHet")} text={tr("ui.wallet.paymentResult.page.donKhongDuocGhi")} />;
  else if (st === "cancelled") body = <Info icon="x" testid="result-cancelled" title={tr("ui.wallet.paymentResult.page.donNapDaHuy")} text={tr("ui.wallet.paymentResult.page.donKhongDuocGhi2")} />;
  else body = timedOut
    ? <Info icon="wait" testid="result-pending" title={tr("ui.wallet.paymentResult.page.vanDangChoXac")} text={tr("ui.wallet.paymentResult.page.chuaNhanDuocXac")} action={<Button variant="outline" onClick={recheck}>{tr("ui.wallet.paymentResult.page.kiemTraLai")}</Button>} />
    : <Info icon="spin" testid="result-waiting" title={tr("ui.wallet.paymentResult.page.dangChoXacNhan")} text={tr("ui.wallet.paymentResult.page.vuiLongGiuTrang")} />;

  return (
    <div className="mx-auto max-w-xl space-y-4 p-3 md:p-6">
      <h1 className="text-xl font-bold">{tr("ui.wallet.paymentResult.page.ketQuaNapTien")}</h1>
      <Card>
        {body}
        <p className="mt-4 text-xs text-muted">{notice}</p>
        <div className="mt-4"><Button asChild><Link href="/wallet">{tr("ui.wallet.paymentResult.page.veVi")}</Link></Button></div>
      </Card>
    </div>
  );
}

function Info({ icon, title, text, lines = [], action, testid }: { icon: "ok" | "x" | "wait" | "spin"; title: string; text: string; lines?: string[]; action?: React.ReactNode; testid?: string }) {
  const I = { ok: CheckCircle2, x: XCircle, wait: Clock, spin: Loader2 }[icon];
  const tone = { ok: "text-up", x: "text-down", wait: "text-ref", spin: "text-muted" }[icon];
  return (
    <div role="status" aria-live="polite" data-testid={testid} className="flex gap-3">
      <I className={`mt-0.5 size-6 shrink-0 ${tone} ${icon === "spin" ? "animate-spin" : ""}`} aria-hidden />
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-sm">{text}</p>
        {lines.filter(Boolean).map((l) => <p key={l} className="text-sm text-muted tabular-nums">{l}</p>)}
        {action && <div className="pt-2">{action}</div>}
      </div>
    </div>
  );
}

export default function PaymentResultPage() {
  return <Suspense fallback={<div className="p-4"><LoadingState rows={2} /></div>}><Result /></Suspense>;
}
