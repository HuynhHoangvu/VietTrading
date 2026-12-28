"use client";
import { Search, UserPlus } from "lucide-react";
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
import { useCreateStaff, usePatchStaff, useStaffUsers, type StaffUser } from "@/lib/api/staff";
import { fmtDateTime } from "@/lib/format";
import { Pager, StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
/** Bốn vai trò API cho đổi trực tiếp. Vai trò khác chỉ hiện nhãn: ô chọn không có giá trị đó sẽ hiện nhầm thành "Quản trị". */
const EDITABLE = ["admin", "manager", "support", "risk"];
type Ask = { u: StaffUser; body: { role?: "admin" | "manager" | "support" | "risk"; status?: "active" | "locked" }; ok: string; text: string };
const roleLabel = (r: string) => tr(`role.${r}`);

export function Users() {
  const { user } = useAccount(), toast = useToast(), patch = usePatchStaff();
  const [role, setRole] = useState(""), [text, setText] = useState(""), [q, setQ] = useState(""), [page, setPage] = useState(1), [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => { const t = setTimeout(() => { setQ(text); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  const list = useStaffUsers(role, q, page);
  const change = ({ u, body, ok }: Ask) =>
    patch.mutate({ id: u.id, body }, { onSettled: () => setAsk(null), onSuccess: () => toast({ title: ok }), onError: (e) => toast({ title: tr("ui.staff.users.chuaDoiDuoc"), description: friendly(e).message }) });
  return (
    <StaffPage title={tr("ui.staff.users.nhanVien")} hint={tr("ui.staff.users.taoDoiVaiTro")} actions={<CreateStaff />}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 sm:max-w-sm">
          <span className="sr-only">{tr("ui.staff.users.timTheoTenHoac")}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("ui.staff.users.timTheoTenHoac")} className="pl-9" type="search" />
        </label>
        <select aria-label={tr("ui.staff.users.locTheoVaiTro")} value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }} className={`${SELECT} sm:w-48`}>
          <option value="">{tr("ui.staff.users.moiVaiTro")}</option>
          {["admin", "manager", "ib", "support", "risk"].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </select>
      </div>
      <Card>
        <QueryView q={list} rows={5} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.users.khongCoNhanVien") }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption={tr("ui.staff.users.danhSachNhanVien")} rowKey={(u) => u.id} rows={d.items} cols={[
              { key: "name", label: tr("ui.staff.users.nhanVien"), primary: true, render: (u) => <span className="font-medium">{u.full_name}</span> },
              { key: "email", label: "Email", render: (u) => <span className="text-muted">{u.email}</span> },
              { key: "role", label: tr("ui.staff.users.vaiTro"), render: (u) => u.id === user?.id || !EDITABLE.includes(u.role) ? <Badge tone="brand">{roleLabel(u.role)}</Badge> : (
                <select aria-label={tr("ui.staff.users.vaiTroCua", { full_name: u.full_name })} value={u.role} onChange={(e) => setAsk({ u, body: { role: e.target.value as "admin" }, ok: tr("ui.staff.users.daDoiVaiTro"), text: tr("ui.staff.users.hoiDoiVaiTro", { name: u.full_name, from: roleLabel(u.role), to: roleLabel(e.target.value) }) })} className="min-h-11 rounded-md border border-line bg-bg px-2 text-sm md:min-h-9">
                  {EDITABLE.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                </select>) },
              { key: "st", label: tr("ui.staff.users.trangThai"), render: (u) => <Badge tone={u.status === "active" ? "up" : "down"}>{u.status === "active" ? tr("ui.staff.users.hoatDong") : u.status === "locked" ? tr("ui.staff.users.daKhoa") : tr("ui.staff.users.daDong")}</Badge> },
              { key: "at", label: tr("ui.staff.users.taoLuc"), render: (u) => <span className="text-muted">{fmtDateTime(u.created_at)}</span>, hideCard: true },
              { key: "act", label: "", align: "right", render: (u) => u.id === user?.id ? <span className="text-xs text-muted" title={tr("ui.staff.users.khongTuKhoaChinh")}>{tr("ui.staff.users.ban")}</span> : (
                <Button variant="outline" size="sm" disabled={u.status === "closed"} onClick={() => setAsk(u.status === "active" ? { u, body: { status: "locked" }, ok: tr("ui.staff.users.daKhoa"), text: tr("ui.staff.users.hoiKhoa", { name: u.full_name }) } : { u, body: { status: "active" }, ok: tr("ui.staff.users.daMoKhoa"), text: tr("ui.staff.users.hoiMoKhoa", { name: u.full_name }) })}>{u.status === "active" ? tr("ui.staff.users.khoa") : tr("ui.staff.users.moKhoa")}</Button>) },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>
      <Dialog open={!!ask} onOpenChange={(o) => { if (!o) setAsk(null); }}>
        {ask && <DialogContent title={tr("ui.staff.users.xacNhan")} description={ask.text}>
          <div className="flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.users.huy")}</Button></DialogClose><Button loading={patch.isPending} onClick={() => change(ask)}>{tr("ui.staff.users.dongY")}</Button></div>
        </DialogContent>}
      </Dialog>
    </StaffPage>
  );
}

function CreateStaff() {
  const m = useCreateStaff(), toast = useToast();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ full_name: "", email: "", password: "", role: "support", rebate: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setV({ ...v, [k]: e.target.value }); setErrs({}); };
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.full_name.trim().length < 2) e.full_name = tr("ui.staff.users.nhapHoTen");
    if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) e.email = tr("ui.staff.users.emailChuaDungDinh");
    if (v.password.length < 10 || !/[A-Za-z]/.test(v.password) || !/\d/.test(v.password)) e.password = tr("ui.staff.users.matKhauTamIt");
    if (v.role === "ib" && !/^\d+(\.\d+)?$/.test(v.rebate)) e.rebate = tr("ui.staff.users.nhapRebateMoiLot");
    if (Object.keys(e).length) { setErrs(e); return; }
    m.mutate({ full_name: v.full_name.trim(), email: v.email.trim().toLowerCase(), password: v.password, role: v.role as "admin", ...(v.role === "ib" ? { rebate_per_lot: v.rebate } : {}) }, {
      onSuccess: (u) => { toast({ title: tr("ui.staff.users.daTao", { full_name: u.full_name }), description: v.role === "ib" ? tr("ui.staff.users.ibMoiCoMa") : tr("ui.staff.users.guiMatKhauTam") }); setOpen(false); setV({ full_name: "", email: "", password: "", role: "support", rebate: "" }); },
      onError: (err) => { const f = friendly(err); setErrs({ ...f.fields, form: f.message }); },
    });
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}><UserPlus className="size-4" aria-hidden />{tr("ui.staff.users.taoNhanVien")}</Button>
      <DialogContent title={tr("ui.staff.users.taoNhanVien")} description={tr("ui.staff.users.chonDungVaiTro")}>
        <div className="space-y-3">
          <Field label={tr("ui.staff.users.hoTen")} htmlFor="s-name" error={errs.full_name}><Input id="s-name" value={v.full_name} onChange={set("full_name")} invalid={!!errs.full_name} autoComplete="off" /></Field>
          <Field label="Email" htmlFor="s-email" error={errs.email}><Input id="s-email" type="email" value={v.email} onChange={set("email")} invalid={!!errs.email} autoComplete="off" /></Field>
          <Field label={tr("ui.staff.users.vaiTro")} htmlFor="s-role"><select id="s-role" value={v.role} onChange={set("role")} className={SELECT}>{["support", "risk", "manager", "ib", "admin"].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</select></Field>
          {v.role === "ib" && <Field label={tr("ui.staff.users.rebateMoiLotUsd")} htmlFor="s-rebate" error={errs.rebate}><Input id="s-rebate" inputMode="decimal" value={v.rebate} onChange={set("rebate")} invalid={!!errs.rebate} /></Field>}
          <Field label={tr("ui.staff.users.matKhauTam")} htmlFor="s-pw" error={errs.password} hint={tr("ui.staff.users.itNhat10Ky")}><Input id="s-pw" type="password" value={v.password} onChange={set("password")} invalid={!!errs.password} autoComplete="new-password" /></Field>
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.users.huy")}</Button></DialogClose><Button loading={m.isPending} onClick={submit}>{tr("ui.staff.users.tao")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}
