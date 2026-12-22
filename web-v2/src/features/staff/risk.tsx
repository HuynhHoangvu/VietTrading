"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account";
import { friendly } from "@/lib/api/problem";
import { useFreeze, useRiskAccounts, type RiskAccount } from "@/lib/api/staff";
import { fmtMoney } from "@/lib/format";
import { can, denyReason } from "@/lib/permissions";
import { StaffPage, Stat } from "./shared";

/** Mức ký quỹ so với ngưỡng của chính tài khoản: dưới stop-out là nguy hiểm, dưới margin call là cảnh báo. */
function level(a: RiskAccount): { tone: "up" | "warn" | "down" | "neutral"; label: string } {
  if (a.status === "suspended") return { tone: "neutral", label: "Đã đóng băng" };
  const ml = Number(a.margin_level);
  if (!a.margin_level || Number.isNaN(ml)) return { tone: "neutral", label: "Chưa dùng ký quỹ" };
  if (ml <= Number(a.stop_out_level)) return { tone: "down", label: "Dưới stop-out" };
  if (ml <= Number(a.margin_call_level)) return { tone: "warn", label: "Margin call" };
  return { tone: "up", label: "An toàn" };
}

export function Risk() {
  const { role } = useAccount(), q = useRiskAccounts();
  const items = q.data?.items ?? [];
  return (
    <StaffPage title="Rủi ro" hint="Tài khoản live đang có vị thế, xếp theo mức ký quỹ thấp nhất. Tự làm mới mỗi 15 giây. Giá chưa đủ thì mức ký quỹ chưa chắc đúng.">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Tài khoản có vị thế" value={q.data?.total ?? "…"} />
        <Stat label="Margin call" value={items.filter((a) => level(a).label === "Margin call").length} tone={items.some((a) => level(a).label === "Margin call") ? "warn" : undefined} />
        <Stat label="Dưới stop-out" value={items.filter((a) => level(a).tone === "down").length} tone={items.some((a) => level(a).tone === "down") ? "down" : undefined} />
      </div>
      <Card>
        <QueryView q={q} rows={5} empty={{ when: (d) => d.items.length === 0, title: "Không có tài khoản nào đang giữ vị thế" }} render={(d) => (
          <DataTable caption="Tài khoản theo mức ký quỹ" rowKey={(a) => a.account_id} rows={d.items} cols={[
            { key: "n", label: "Khách hàng", primary: true, render: (a) => <span className="font-medium">{a.full_name}</span> },
            { key: "eq", label: "Equity", align: "right", render: (a) => fmtMoney(a.equity) },
            { key: "mu", label: "Ký quỹ dùng", align: "right", render: (a) => fmtMoney(a.margin_used) },
            { key: "ml", label: "Mức ký quỹ", align: "right", render: (a) => a.margin_level ? `${Number(a.margin_level).toFixed(1)}%` : "—" },
            { key: "pos", label: "Vị thế", align: "right", render: (a) => a.open_positions },
            { key: "st", label: "Tình trạng", render: (a) => { const l = level(a); return <span className="flex items-center gap-1"><Badge tone={l.tone}>{l.label}</Badge>{!a.prices_complete && <Badge tone="warn">Thiếu giá</Badge>}</span>; } },
            { key: "act", label: "", align: "right", render: (a) => can(role, "risk.intervene") ? <FreezeButton a={a} /> : <span className="text-xs text-muted" title={denyReason(role, "risk.intervene") ?? ""}>Chỉ xem</span> },
          ]} />
        )} />
      </Card>
    </StaffPage>
  );
}

function FreezeButton({ a }: { a: RiskAccount }) {
  const m = useFreeze(), toast = useToast();
  const [open, setOpen] = useState(false), [reason, setReason] = useState(""), [err, setErr] = useState<string | null>(null);
  const freeze = a.status !== "suspended";
  const go = () => {
    if (reason.trim().length < 3) { setErr("Nhập lý do (ít nhất 3 ký tự)."); return; }
    m.mutate({ id: a.account_id, freeze, reason: reason.trim() }, {
      onSuccess: () => { toast({ title: freeze ? "Đã đóng băng tài khoản" : "Đã mở lại tài khoản" }); setOpen(false); setReason(""); },
      onError: (e) => setErr(friendly(e).message),
    });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setErr(null); }}>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>{freeze ? "Đóng băng" : "Mở lại"}</Button>
      <DialogContent title={freeze ? `Đóng băng tài khoản của ${a.full_name}?` : `Mở lại tài khoản của ${a.full_name}?`} description={freeze ? "Khách không đặt được lệnh mới. Vị thế đang mở vẫn được giám sát. Thao tác được ghi vào nhật ký kiểm toán." : "Khách giao dịch lại bình thường."}>
        <Field label="Lý do" htmlFor="fz-reason" error={err ?? undefined}><Input id="fz-reason" value={reason} onChange={(e) => { setReason(e.target.value); setErr(null); }} invalid={!!err} /></Field>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">Huỷ</Button></DialogClose><Button loading={m.isPending} onClick={go}>{freeze ? "Đóng băng" : "Mở lại"}</Button></div>
      </DialogContent>
    </Dialog>
  );
}
