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
import { fmtMoney, fmtPercent } from "@/lib/format";
import { can, denyReason } from "@/lib/permissions";
import { StaffPage, Stat } from "./shared";
import { tr } from "@/i18n/runtime";

/** Mức ký quỹ so với ngưỡng của chính tài khoản: dưới stop-out là nguy hiểm, dưới margin call là cảnh báo. */
function level(a: RiskAccount): { tone: "up" | "warn" | "down" | "neutral"; label: string } {
  if (a.status === "suspended") return { tone: "neutral", label: tr("ui.staff.risk.daDongBang") };
  const ml = Number(a.margin_level);
  if (!a.margin_level || Number.isNaN(ml)) return { tone: "neutral", label: tr("ui.staff.risk.chuaDungKyQuy") };
  if (ml <= Number(a.stop_out_level)) return { tone: "down", label: tr("ui.staff.risk.duoiStopOut") };
  if (ml <= Number(a.margin_call_level)) return { tone: "warn", label: "Margin call" };
  return { tone: "up", label: tr("ui.staff.risk.anToan") };
}

export function Risk() {
  const { roles: role } = useAccount(), q = useRiskAccounts();
  const items = q.data?.items ?? [];
  return (
    <StaffPage title={tr("ui.staff.risk.ruiRo")} hint={tr("ui.staff.risk.taiKhoanLiveDang")}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={tr("ui.staff.risk.taiKhoanCoVi")} value={q.data?.total ?? "…"} />
        <Stat label="Margin call" value={items.filter((a) => level(a).label === "Margin call").length} tone={items.some((a) => level(a).label === "Margin call") ? "warn" : undefined} />
        <Stat label={tr("ui.staff.risk.duoiStopOut")} value={items.filter((a) => level(a).tone === "down").length} tone={items.some((a) => level(a).tone === "down") ? "down" : undefined} />
      </div>
      <Card>
        <QueryView q={q} rows={5} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.risk.khongCoTaiKhoan") }} render={(d) => (
          <DataTable caption={tr("ui.staff.risk.taiKhoanTheoMuc")} rowKey={(a) => a.account_id} rows={d.items} cols={[
            { key: "n", label: tr("ui.staff.risk.khachHang"), primary: true, render: (a) => <span className="font-medium">{a.full_name}</span> },
            { key: "eq", label: tr("ui.account.summaryCard.vonThuc"), align: "right", render: (a) => fmtMoney(a.equity) },
            { key: "mu", label: tr("ui.staff.risk.kyQuyDung"), align: "right", render: (a) => fmtMoney(a.margin_used) },
            { key: "ml", label: tr("ui.staff.risk.mucKyQuy"), align: "right", render: (a) => a.margin_level ? fmtPercent(a.margin_level, 1) : "—" },
            { key: "pos", label: tr("ui.staff.risk.viThe"), align: "right", render: (a) => a.open_positions },
            { key: "st", label: tr("ui.staff.risk.tinhTrang"), render: (a) => { const l = level(a); return <span className="flex items-center gap-1"><Badge tone={l.tone}>{l.label}</Badge>{!a.prices_complete && <Badge tone="warn">{tr("ui.staff.risk.thieuGia")}</Badge>}</span>; } },
            { key: "act", label: "", align: "right", render: (a) => can(role, "risk.intervene") ? <FreezeButton a={a} /> : <span className="text-xs text-muted" title={denyReason(role, "risk.intervene") ?? ""}>{tr("ui.staff.risk.chiXem")}</span> },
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
    if (reason.trim().length < 3) { setErr(tr("ui.staff.risk.nhapLyDoIt")); return; }
    m.mutate({ id: a.account_id, freeze, reason: reason.trim() }, {
      onSuccess: () => { toast({ title: freeze ? tr("ui.staff.risk.daDongBangTai") : tr("ui.staff.risk.daMoLaiTai") }); setOpen(false); setReason(""); },
      onError: (e) => setErr(friendly(e).message),
    });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setErr(null); }}>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>{freeze ? tr("ui.staff.risk.dongBang") : tr("ui.staff.risk.moLai")}</Button>
      <DialogContent title={freeze ? tr("ui.staff.risk.dongBangTaiKhoan", { full_name: a.full_name }) : tr("ui.staff.risk.moLaiTaiKhoan", { full_name: a.full_name })} description={freeze ? tr("ui.staff.risk.khachKhongDatDuoc") : tr("ui.staff.risk.khachGiaoDichLai")}>
        <Field label={tr("ui.staff.risk.lyDo")} htmlFor="fz-reason" error={err ?? undefined}><Input id="fz-reason" value={reason} onChange={(e) => { setReason(e.target.value); setErr(null); }} invalid={!!err} /></Field>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.risk.huy")}</Button></DialogClose><Button loading={m.isPending} onClick={go}>{freeze ? tr("ui.staff.risk.dongBang") : tr("ui.staff.risk.moLai")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}
