"use client";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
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
import { subjectLabel, useFees, usePolicyHistory, usePolicySettings, usePutFee, usePutGroupFee, usePutSetting, type PolicySetting } from "@/lib/api/policy";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { can, denyReason } from "@/lib/permissions";
import { Pager, StaffPage } from "./shared";
import { tr, trMap } from "@/i18n/runtime";

const GROUP_LABEL: Record<string, string> = trMap({ crypto: "ui.staff.policy.group.crypto", metal: "ui.staff.policy.group.metal", energy: "ui.staff.policy.group.energy", index: "ui.staff.policy.group.index", equity: "ui.staff.policy.group.equity", fx: "ui.staff.policy.group.fx", agri: "ui.staff.policy.group.agri" });
const SELECT = "min-h-11 rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";

/** Hộp thoại sửa một giá trị số kèm lý do bắt buộc (mọi thay đổi quy định đều ghi lịch sử). */
export function ValueDialog({ title, description, unit, initial, trigger, onSubmit }: {
  title: string; description: string; unit: string; initial: string; trigger: string; onSubmit: (value: string, reason: string) => Promise<unknown>;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false), [value, setValue] = useState(initial), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [errs, setErrs] = useState<Record<string, string>>({});
  const go = async () => {
    const e: Record<string, string> = {};
    if (!/^\d+(\.\d+)?$/.test(value.trim())) e.value = tr("ui.staff.policy.nhapMotSoKhong");
    if (reason.trim().length < 3) e.reason = tr("ui.staff.policy.nhapLyDoIt");
    if (Object.keys(e).length) { setErrs(e); return; }
    setBusy(true);
    try { await onSubmit(value.trim(), reason.trim()); toast({ title: tr("ui.staff.policy.daLuuVaGhi") }); setOpen(false); setReason(""); }
    catch (x) { const f = friendly(x); setErrs({ ...f.fields, form: f.message }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setValue(initial); setErrs({}); } }}>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>{trigger}</Button>
      <DialogContent title={title} description={description}>
        <div className="space-y-3">
          <Field label={tr("ui.staff.policy.giaTriMoi", { unit })} htmlFor="pv-value" error={errs.value}><Input id="pv-value" inputMode="decimal" value={value} onChange={(e) => { setValue(e.target.value); setErrs({}); }} invalid={!!errs.value} /></Field>
          <Field label={tr("ui.staff.policy.lyDo")} htmlFor="pv-reason" error={errs.reason}><Input id="pv-reason" value={reason} onChange={(e) => { setReason(e.target.value); setErrs({}); }} invalid={!!errs.reason} /></Field>
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.policy.huy")}</Button></DialogClose><Button loading={busy} onClick={go}>{tr("ui.staff.policy.luu")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

const trim = (v: string) => (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);
const ruleNote: Record<string, string> = trMap({ ib_max_rebate_per_lot: "ui.staff.policy.ruleNote.ib_max_rebate_per_lot", four_eyes_usd: "ui.staff.policy.ruleNote.four_eyes_usd" });

function SettingCard({ s, editable }: { s: PolicySetting; editable: boolean }) {
  const put = usePutSetting();
  return (
    <Card className="space-y-2">
      <p className="text-sm font-semibold">{s.label}</p>
      <p className="text-2xl font-bold tabular-nums" data-testid={`setting-${s.key}`}>{trim(s.value)} <span className="text-sm font-normal text-muted">{s.unit}</span></p>
      <p className="text-xs text-muted">{ruleNote[s.key]}</p>
      <p className="text-xs text-muted">{s.updated_at ? tr("ui.staff.policy.lastEdit", { at: fmtDateTime(s.updated_at), by: s.updated_by_name ? tr("ui.staff.policy.by", { name: s.updated_by_name }) : "" }) : tr("ui.staff.policy.dangDungGiaTri")}</p>
      {editable
        ? <ValueDialog title={s.label} description={tr("ui.staff.policy.gioiHanDen", { p1: trim(s.min), p2: trim(s.max), unit: s.unit })} unit={s.unit} initial={trim(s.value)} trigger={tr("ui.staff.policy.sua")} onSubmit={(value, reason) => put.mutateAsync({ key: s.key, value, reason })} />
        : <p className="text-xs text-muted">{tr("ui.staff.policy.chiQuanTriDuoc")}</p>}
    </Card>
  );
}

function FeeEditor({ id, symbol, current }: { id: number; symbol: string; current: string }) {
  const put = usePutFee();
  return <ValueDialog title={tr("ui.staff.policy.phi", { symbol })} description={tr("ui.staff.policy.phiThuCuaKhach")} unit="USD/lot" initial={trim(current)} trigger={tr("ui.staff.policy.sua")}
    onSubmit={(value, reason) => put.mutateAsync({ id, commission_per_lot: value, reason })} />;
}

function GroupFeeEditor({ grp }: { grp: string }) {
  const put = usePutGroupFee();
  return <ValueDialog title={tr("ui.staff.policy.phiCaNhom", { p1: GROUP_LABEL[grp] ?? grp })} description={tr("ui.staff.policy.datCungMotMuc")} unit="USD/lot" initial="0" trigger={tr("ui.staff.policy.datCaNhom")}
    onSubmit={(value, reason) => put.mutateAsync({ grp, commission_per_lot: value, reason })} />;
}

export function Policy() {
  const { roles: role } = useAccount(), editable = can(role, "policy.edit");
  const settings = usePolicySettings();
  const [grp, setGrp] = useState(""), [text, setText] = useState(""), [q, setQ] = useState(""), [page, setPage] = useState(1), [hp, setHp] = useState(1), [prefix, setPrefix] = useState("");
  useEffect(() => { const t = setTimeout(() => { setQ(text); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  const fees = useFees(grp, q, page), hist = usePolicyHistory(prefix, hp);
  return (
    <StaffPage title={tr("ui.staff.policy.phiVaQuyDinh")} hint={tr("ui.staff.policy.moiMucDuoiDay", { p1: editable ? "" : denyReason(role, "policy.edit") ?? "" })}>
      <QueryView q={settings} rows={2} render={(d) => <div className="grid gap-3 md:grid-cols-2">{d.items.map((s) => <SettingCard key={s.key} s={s} editable={editable} />)}</div>} />

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">{tr("ui.staff.policy.phiThuCuaKhach2")}</h2>
        <p className="text-xs text-muted">{tr("ui.staff.policy.phiThuCaLuc")}</p>
        <QueryView q={fees} rows={3} render={(d) => (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {d.groups.map((g) => (
              <div key={g.grp} className="flex items-center justify-between gap-2 rounded-md border border-line p-2 text-sm">
                <div><p className="font-medium">{GROUP_LABEL[g.grp] ?? g.grp} <span className="text-muted">({g.count})</span></p>
                  <p className="text-xs text-muted tabular-nums">{g.min === g.max ? `${trim(g.min)} USD/lot` : tr("ui.staff.policy.denUsdLot", { p1: trim(g.min), p2: trim(g.max) })}</p></div>
                {editable && <GroupFeeEditor grp={g.grp} />}
              </div>))}
          </div>
        )} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 sm:max-w-xs"><span className="sr-only">{tr("ui.staff.policy.timSanPham")}</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("ui.staff.policy.timMaHoacTen")} className="pl-9" type="search" /></label>
          <select aria-label={tr("ui.staff.policy.locNhom")} value={grp} onChange={(e) => { setGrp(e.target.value); setPage(1); }} className={`${SELECT} sm:w-44`}>
            <option value="">{tr("ui.staff.policy.moiNhom")}</option>{Object.entries(GROUP_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <QueryView q={fees} rows={5} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.policy.khongCoSanPham") }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption={tr("ui.staff.policy.phiTheoSanPham")} rowKey={(f) => f.id} rows={d.items} cols={[
              { key: "sym", label: tr("ui.staff.policy.sanPham"), primary: true, render: (f) => <span className="font-medium">{f.symbol}</span> },
              { key: "name", label: tr("ui.staff.policy.ten"), render: (f) => <span className="text-muted">{f.name}</span>, hideCard: true },
              { key: "grp", label: tr("ui.staff.policy.nhom"), render: (f) => GROUP_LABEL[f.grp] ?? f.grp },
              { key: "fee", label: tr("ui.staff.policy.phiMoiLotMoi"), align: "right", render: (f) => Number(f.commission_per_lot) === 0 ? <Badge tone="neutral">{tr("ui.staff.policy.khongThuPhi")}</Badge> : <span className="tabular-nums">{fmtMoney(f.commission_per_lot)}</span> },
              { key: "act", label: "", align: "right", render: (f) => editable ? <FeeEditor id={f.id} symbol={f.symbol} current={f.commission_per_lot} /> : null },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{tr("ui.staff.policy.lichSuThayDoi")}</h2>
          <select aria-label={tr("ui.staff.policy.locLichSu")} value={prefix} onChange={(e) => { setPrefix(e.target.value); setHp(1); }} className={`${SELECT} sm:w-48`}>
            <option value="">{tr("ui.staff.policy.tatCa")}</option><option value="fee:">{tr("ui.staff.policy.phiSanPham")}</option><option value="setting:">{tr("ui.staff.policy.mucQuyDinh")}</option><option value="rebate:">Rebate IB</option>
          </select>
        </div>
        <QueryView q={hist} rows={4} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.policy.chuaCoThayDoi") }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption={tr("ui.staff.policy.lichSuThayDoi2")} rowKey={(h) => h.id} rows={d.items} cols={[
              { key: "at", label: tr("ui.staff.policy.thoiDiem"), primary: true, render: (h) => fmtDateTime(h.created_at) },
              { key: "what", label: tr("ui.staff.policy.doiTuong"), render: (h) => subjectLabel(h.subject) },
              { key: "chg", label: tr("ui.staff.policy.giaTri"), render: (h) => <span className="tabular-nums">{h.old_value == null ? "—" : trim(h.old_value)} → <span className="font-semibold">{trim(h.new_value)}</span></span> },
              { key: "who", label: tr("ui.staff.policy.nguoiSua"), render: (h) => h.changed_by_name ?? "—" },
              { key: "why", label: tr("ui.staff.policy.lyDo"), render: (h) => <span className="text-muted">{h.reason}</span> },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setHp} />
          </div>
        )} />
      </Card>
    </StaffPage>
  );
}
