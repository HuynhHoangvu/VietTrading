"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { useAccount } from "@/lib/account";
import { useCreatePayment, usePaymentConfig } from "@/lib/api/payments";
import { friendly } from "@/lib/api/problem";
import { checkAmount, estimateUsd, fmtUsd, fmtVnd, formatVndInput, parseVnd, safeRedirectUrl } from "@/lib/payments/logic";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { tr } from "@/i18n/runtime";

/** Hộp thoại nạp tiền qua cổng (sandbox). Một lần bấm "Tiếp tục" chỉ gửi một yêu cầu; sau khi có payment_url thì giữ nút khoá trong lúc trình duyệt chuyển trang. */
export function DepositDialog() {
  const { account } = useAccount();
  const cfg = usePaymentConfig();
  const m = useCreatePayment();
  const [open, setOpen] = useState(false), [text, setText] = useState(""), [touched, setTouched] = useState(false), [err, setErr] = useState<string | null>(null), [redirecting, setRedirecting] = useState(false);
  const op = useRef(new IdempotentOp()), busy = useRef(false);
  const vnd = parseVnd(text), fieldErr = touched || text ? checkAmount(vnd, cfg.data) : null, usd = estimateUsd(vnd, cfg.data?.vnd_per_usd);
  const canGo = !!account && !!cfg.data && !checkAmount(vnd, cfg.data) && !redirecting;

  const go = () => {
    setTouched(true);
    if (busy.current || !canGo || !vnd) return; // chặn bấm đúp trước khi React kịp vẽ lại
    busy.current = true; setErr(null);
    const body = { account_id: account!.id, amount_vnd: vnd.toFixed(0) };
    m.mutate({ body, key: op.current.keyFor(body) }, {
      onSuccess: (r) => {
        op.current.settle();
        const url = safeRedirectUrl(r.payment_url);
        if (!url) { busy.current = false; setErr(tr("ui.payments.depositDialog.generic")); return; }
        setRedirecting(true); window.location.assign(url);
      },
      onError: (e) => { op.current.settle(e); busy.current = false; const f = friendly(e); setErr(f.code ? f.message : tr("ui.payments.depositDialog.generic")); },
    });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!redirecting) { setOpen(o); if (!o) { setErr(null); setTouched(false); } } }}>
      <DialogTrigger asChild><Button disabled={!account || cfg.isError}>{tr("ui.payments.depositDialog.napTien")}</Button></DialogTrigger>
      <DialogContent title={tr("ui.payments.depositDialog.napTienVaoTai")} description={cfg.data?.notice}>
        <form onSubmit={(e) => { e.preventDefault(); go(); }} className="space-y-3" noValidate>
          <Field label={tr("ui.payments.depositDialog.soTienVnd")} htmlFor="deposit-vnd" error={fieldErr ?? undefined} hint={cfg.data ? tr("ui.payments.depositDialog.tuDenVndMoi", { p1: fmtVnd(cfg.data.min_vnd), p2: fmtVnd(cfg.data.max_vnd) }) : undefined}>
            <input id="deposit-vnd" value={text} inputMode="numeric" pattern="[0-9]*" autoComplete="off" enterKeyHint="go" placeholder="0" disabled={redirecting} aria-invalid={!!fieldErr || undefined} aria-describedby={fieldErr ? "deposit-vnd-error" : undefined}
              onChange={(e) => setText(formatVndInput(e.target.value))} onBlur={() => setTouched(true)}
              className="min-h-11 w-full rounded-md border border-line bg-bg px-3 text-right text-base tabular-nums text-fg aria-[invalid=true]:border-down md:min-h-10 md:text-sm" />
          </Field>
          <div className="rounded-md bg-bg-alt p-3 text-sm" data-testid="usd-estimate">
            <p className="flex items-baseline justify-between gap-2"><span className="text-muted">{tr("ui.payments.depositDialog.uocTinhNhanDuoc")}</span><strong className="tabular-nums">{usd ? `${fmtUsd(usd)} USD` : "—"}</strong></p>
            {cfg.data && <p className="mt-1 text-xs text-muted">{tr("ui.payments.depositDialog.rateNote", { rate: fmtVnd(cfg.data.vnd_per_usd) })}</p>}
          </div>
          {cfg.isError && <p role="alert" className="text-sm text-down">{tr("ui.payments.depositDialog.chuaTaiDuocCau")}</p>}
          {err && <p role="alert" className="text-sm text-down" data-testid="deposit-error">{err}</p>}
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="outline" disabled={redirecting}>{tr("ui.payments.depositDialog.huy")}</Button></DialogClose>
            <Button type="submit" loading={m.isPending || redirecting} disabled={!canGo && !m.isPending}>{redirecting ? tr("ui.payments.depositDialog.dangChuyenSangCong") : tr("ui.payments.depositDialog.tiepTuc")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
