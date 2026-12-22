"use client";
// Trang mô phỏng cổng thanh toán (chỉ dev + NEXT_PUBLIC_API_MOCK=1). Bấm kết quả thì "cổng" báo cho dữ liệu giả (thay IPN) rồi trình duyệt quay về /wallet/payment-result như VNPay.
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MOCK_ENABLED } from "@/lib/config";
import { fmtVnd } from "@/lib/payments/logic";

type Outcome = "paid" | "failed" | "expired";
const CODE: Record<Outcome, string> = { paid: "00", failed: "24", expired: "15" };

function Gateway() {
  const sp = useSearchParams(), ref = sp.get("txn_ref") ?? "", amount = sp.get("amount_vnd");
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { document.title = "Cổng thanh toán giả (không phải VNPay)"; }, []);
  if (!MOCK_ENABLED) return <main className="p-6 text-sm">Trang này chỉ dùng với dữ liệu giả.</main>;
  const finish = async (o: Outcome) => {
    setBusy(true);
    // Điều kiện viết thẳng process.env để bản không mock bị bỏ hẳn nhánh import (như lib/api/client.ts).
    const { settleFake, MOCK_SIG } = await (process.env.NEXT_PUBLIC_API_MOCK === "1" ? import("@/lib/api/mock/payments") : Promise.reject(new Error("Dữ liệu giả đang tắt")));
    if (!settleFake(ref, o)) { setErr("Không tìm thấy đơn đang chờ với mã này."); setBusy(false); return; }
    window.location.assign(`/wallet/payment-result?${new URLSearchParams({ vnp_TxnRef: ref, vnp_ResponseCode: CODE[o], vnp_SecureHash: MOCK_SIG })}`);
  };
  return (
    <main className="mx-auto max-w-md space-y-4 p-4">
      <Card>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Cổng thanh toán GIẢ (dev), không phải VNPay</p>
        <h1 className="mt-1 text-lg font-bold">Thanh toán đơn {ref || "—"}</h1>
        <p className="mt-1 text-sm tabular-nums">Số tiền: {amount ? `${fmtVnd(amount)} VND` : "—"}</p>
        {err && <p role="alert" className="mt-2 text-sm text-down">{err}</p>}
        <div className="mt-4 grid gap-2">
          <Button disabled={busy || !ref} onClick={() => void finish("paid")}>Thanh toán thành công</Button>
          <Button variant="outline" disabled={busy || !ref} onClick={() => void finish("failed")}>Thanh toán thất bại</Button>
          <Button variant="outline" disabled={busy || !ref} onClick={() => void finish("expired")}>Để đơn hết hạn</Button>
        </div>
      </Card>
    </main>
  );
}
export function FakeVnpay() { return <Suspense fallback={null}><Gateway /></Suspense>; }
