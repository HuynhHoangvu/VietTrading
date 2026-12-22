"use client";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LoadingState } from "@/components/ui/states";
import { LIVE_FALLBACK_NOTICE } from "@/features/payments/live-panel";
import { usePaymentConfig, usePaymentPoll, usePaymentReturn } from "@/lib/api/payments";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime } from "@/lib/format";
import { fmtUsd, fmtVnd, POLL_MAX_MS, readResultParams } from "@/lib/payments/logic";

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
  const notice = cfg.data?.notice ?? LIVE_FALLBACK_NOTICE;
  let body;
  if (!txnRef && !urlId) body = <Info icon="x" title="Không tìm thấy đơn nạp" text="Đường dẫn thiếu mã đơn. Xem lịch sử nạp tiền trong Ví." />;
  else if (ret.isError) body = <Info icon="x" title="Chưa kiểm tra được đơn nạp" text={friendly(ret.error).message} action={<Button variant="outline" onClick={recheck}>Thử lại</Button>} />;
  else if (ret.data && !ret.data.signature_valid) body = <Info icon="x" title="Không xác minh được phản hồi" text="Phản hồi từ cổng thanh toán không hợp lệ nên không dùng để cập nhật số dư. Số dư chỉ thay đổi khi hệ thống xác nhận. Xem lịch sử nạp tiền trong Ví." />;
  else if (ret.data && !id) body = <Info icon="x" title="Không tìm thấy đơn nạp" text="Hệ thống không có đơn nào khớp với đường dẫn này. Xem lịch sử nạp tiền trong Ví." />;
  else if (poll.isError) body = <Info icon="x" title="Chưa kiểm tra được đơn nạp" text={friendly(poll.error).message} action={<Button variant="outline" onClick={recheck}>Thử lại</Button>} />;
  else if (!p) body = <div role="status" aria-label="Đang kiểm tra"><LoadingState rows={2} /></div>;
  else if (st === "paid") body = (
    <Info icon="ok" testid="result-paid" title="Đã nạp thành công" text={`Đã ghi sổ ${fmtUsd(p.amount_usd)} USD vào tài khoản #${p.account_id}.`}
      lines={[`Số tiền thanh toán: ${fmtVnd(p.amount_vnd)} VND`, `Tỷ giá đã chốt: 1 USD = ${fmtVnd(p.fx_vnd_per_usd)} VND`, p.paid_at ? `Thời gian: ${fmtDateTime(p.paid_at)}` : ""]} />
  );
  else if (st === "failed") body = <Info icon="x" testid="result-failed" title="Thanh toán không thành công" text="Đơn nạp chưa được ghi sổ và số dư không đổi. Bạn có thể tạo đơn mới trong Ví." />;
  else if (st === "expired") body = <Info icon="x" testid="result-expired" title="Đơn nạp đã hết hạn" text="Đơn không được ghi sổ và số dư không đổi. Hãy tạo đơn mới trong Ví." />;
  else if (st === "cancelled") body = <Info icon="x" testid="result-cancelled" title="Đơn nạp đã huỷ" text="Đơn không được ghi sổ và số dư không đổi." />;
  else body = timedOut
    ? <Info icon="wait" testid="result-pending" title="Vẫn đang chờ xác nhận" text="Chưa nhận được xác nhận từ cổng thanh toán. Số dư sẽ cập nhật khi hệ thống xác nhận. Bạn có thể kiểm tra lại hoặc xem lịch sử nạp tiền." action={<Button variant="outline" onClick={recheck}>Kiểm tra lại</Button>} />
    : <Info icon="spin" testid="result-waiting" title="Đang chờ xác nhận từ cổng thanh toán" text="Vui lòng giữ trang này, kết quả sẽ tự cập nhật trong giây lát." />;

  return (
    <div className="mx-auto max-w-xl space-y-4 p-3 md:p-6">
      <h1 className="text-xl font-bold">Kết quả nạp tiền</h1>
      <Card>
        {body}
        <p className="mt-4 text-xs text-muted">{notice}</p>
        <div className="mt-4"><Button asChild><Link href="/wallet">Về Ví</Link></Button></div>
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
