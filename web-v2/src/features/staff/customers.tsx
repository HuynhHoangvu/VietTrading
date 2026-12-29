"use client";
import { Search, UserPlus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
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
import { useAssignCustomer } from "@/lib/api/staff";
import { useOwners } from "@/lib/api/pipeline";
import { flattenTree, useCreateCustomer, useCustomer, useCustomers, useFundingList, useIbTree } from "@/lib/api/crm";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { can, grantOf } from "@/lib/permissions";
import { FundingTable } from "./queue";
import { KycBadge, Pager, RiskBadge, StaffPage, Stat } from "./shared";
import { tr } from "@/i18n/runtime";

export function Customers() {
  const { roles: role } = useAccount(), sp = useSearchParams(), router = useRouter(), path = usePathname();
  const ib = Number(sp.get("ib")) || undefined;
  const [text, setText] = useState(sp.get("q") ?? ""), [q, setQ] = useState(text), [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setQ(text); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  const list = useCustomers(q, ib, page);
  const tree = useIbTree(can(role, "ib.view"));
  const ibName = ib ? tree.data?.find((n) => n.user_id === ib)?.full_name ?? `IB #${ib}` : null;
  const scope = grantOf(role, "customers.view")?.scope;
  return (
    <StaffPage title={tr("ui.staff.customers.khachHang")} hint={scope === "tree" ? tr("ui.staff.customers.banThayKhachCua") : scope === "assigned" ? tr("ui.staff.customers.banThayKhachDuoc") : tr("ui.staff.customers.toanBoKhachHang")}
      actions={can(role, "customers.create") ? <CreateCustomer /> : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 sm:max-w-sm">
          <span className="sr-only">{tr("ui.staff.customers.timTheoTenHoac")}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("ui.staff.customers.timTheoTenHoac")} className="pl-9" type="search" />
        </label>
        {ibName && <span className="flex items-center gap-1 text-sm">{tr("ui.staff.customers.nhanh")} <Badge tone="brand">{ibName}</Badge><button className="min-h-11 px-1 text-brand-text hover:underline md:min-h-0" onClick={() => router.replace(path)}>{tr("ui.staff.customers.boLoc")}</button></span>}
      </div>
      <Card>
        <QueryView q={list} rows={6} empty={{ when: (d) => d.items.length === 0, title: q ? tr("ui.staff.customers.khongCoKhachNao", { q }) : tr("ui.staff.customers.chuaCoKhachHang") }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption={tr("ui.staff.customers.danhSachKhachHang")} rowKey={(c) => c.id} rows={d.items} cols={[
              { key: "name", label: tr("ui.staff.customers.khachHang"), primary: true, render: (c) => <Link href={`/staff/customers/${c.id}`} className="inline-flex min-h-11 items-center md:min-h-0 font-medium text-brand-text hover:underline">{c.full_name}</Link> },
              { key: "email", label: "Email", render: (c) => <span className="text-muted">{c.email}</span> },
              { key: "phone", label: tr("ui.staff.customers.dienThoai"), render: (c) => c.phone ?? <span className="text-muted">—</span>, hideCard: true },
              { key: "ib", label: tr("ui.staff.customers.ibPhuTrach"), render: (c) => c.ib_user_id ? (tree.data?.find((n) => n.user_id === c.ib_user_id)?.full_name ?? `#${c.ib_user_id}`) : <span className="text-muted">{tr("ui.staff.customers.trucTiep")}</span> },
              { key: "asg", label: tr("ui.staff.customers.phuTrach"), hideCard: true, render: (c) => c.assigned_to ? (c as { assigned_name?: string | null }).assigned_name ?? `#${c.assigned_to}` : <span className="text-muted">{tr("ui.staff.customers.chuaPhanCong")}</span> },
              { key: "kyc", label: "KYC", render: (c) => <KycBadge s={c.kyc_status} /> },
              { key: "risk", label: tr("ui.staff.customers.ruiRo"), render: (c) => <RiskBadge s={c.risk_level} /> },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>
    </StaffPage>
  );
}

function CreateCustomer() {
  const { role } = useAccount(), m = useCreateCustomer(), toast = useToast(), router = useRouter();
  const tree = useIbTree(can(role, "ib.view"));
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ full_name: "", email: "", phone: "", password: "", ib: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setV({ ...v, [k]: e.target.value }); setErrs({}); };
  const pickIb = role === "admin" || role === "manager"; // IB tạo khách thì khách mặc định thuộc chính IB đó (API quyết định)
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.full_name.trim().length < 2) e.full_name = tr("ui.staff.customers.nhapHoTen");
    if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) e.email = tr("ui.staff.customers.emailChuaDungDinh");
    if (v.password.length < 10 || !/[A-Za-z]/.test(v.password) || !/\d/.test(v.password)) e.password = tr("ui.staff.customers.matKhauTamIt");
    if (Object.keys(e).length) { setErrs(e); return; }
    m.mutate({ full_name: v.full_name.trim(), email: v.email.trim().toLowerCase(), password: v.password, ...(v.phone.trim() ? { phone: v.phone.trim() } : {}), ...(pickIb && v.ib ? { ib_user_id: Number(v.ib) } : {}) }, {
      onSuccess: (c) => { toast({ title: tr("ui.staff.customers.daTaoKhach", { full_name: c.full_name }), description: tr("ui.staff.customers.guiMatKhauTam") }); setOpen(false); router.push(`/staff/customers/${c.id}`); },
      onError: (err) => { const f = friendly(err); setErrs({ ...f.fields, form: f.message }); },
    });
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}><UserPlus className="size-4" aria-hidden />{tr("ui.staff.customers.taoKhachHang")}</Button>
      <DialogContent title={tr("ui.staff.customers.taoKhachHang")} description={tr("ui.staff.customers.heThongTaoHo")}>
        <div className="space-y-3">
          <Field label={tr("ui.staff.customers.hoTen")} htmlFor="c-name" error={errs.full_name}><Input id="c-name" value={v.full_name} onChange={set("full_name")} invalid={!!errs.full_name} autoComplete="off" /></Field>
          <Field label="Email" htmlFor="c-email" error={errs.email}><Input id="c-email" type="email" value={v.email} onChange={set("email")} invalid={!!errs.email} autoComplete="off" /></Field>
          <Field label={tr("ui.staff.customers.dienThoaiKhongBat")} htmlFor="c-phone"><Input id="c-phone" value={v.phone} onChange={set("phone")} inputMode="tel" /></Field>
          <Field label={tr("ui.staff.customers.matKhauTam")} htmlFor="c-pw" error={errs.password} hint={tr("ui.staff.customers.itNhat10Ky")}><Input id="c-pw" type="password" value={v.password} onChange={set("password")} invalid={!!errs.password} autoComplete="new-password" /></Field>
          {pickIb && (
            <Field label={tr("ui.staff.customers.ibPhuTrach")} htmlFor="c-ib">
              <select id="c-ib" value={v.ib} onChange={set("ib")} className="min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm">
                <option value="">{tr("ui.staff.customers.khachTrucTiepKhong")}</option>
                {flattenTree(tree.data ?? []).map((n) => <option key={n.user_id} value={n.user_id}>{"— ".repeat(n.path.length)}{n.full_name}</option>)}
              </select>
            </Field>
          )}
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose asChild><Button variant="outline">{tr("ui.staff.customers.huy")}</Button></DialogClose>
          <Button loading={m.isPending} onClick={submit}>{tr("ui.staff.customers.tao")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AssignSupport({ id, current, name }: { id: number; current: number | null; name: string | null }) {
  const { roles: role } = useAccount(), toast = useToast(), m = useAssignCustomer();
  const editable = can(role, "customers.assign");
  const staff = (useOwners(editable).data ?? []).filter((u) => ["support", "sales"].includes(u.role));
  if (!editable) return <>{name ?? tr("ui.staff.customers.chuaPhanCong")}</>;
  return (
    <select aria-label={tr("ui.staff.customers.nhanVienCrmPhu")} value={current ?? ""} disabled={m.isPending} className="min-h-9 max-w-full rounded-md border border-line bg-bg px-2 text-sm"
      onChange={(e) => m.mutate({ id, support_user_id: e.target.value ? Number(e.target.value) : null }, { onSuccess: () => toast({ title: tr("ui.staff.customers.daCapNhatPhan") }), onError: (err) => toast({ title: tr("ui.staff.customers.chuaPhanCongDuoc"), description: friendly(err).message }) })}>
      <option value="">{tr("ui.staff.customers.chuaPhanCong")}</option>
      {current !== null && !staff.some((u) => u.id === current) && <option value={current}>{name ?? `#${current}`}</option>}
      {staff.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
    </select>
  );
}

export function CustomerProfile({ id }: { id: number }) {
  const c = useCustomer(id);
  const fr = useFundingList({ user_id: id, page_size: 10 }, { enabled: c.isSuccess });
  return (
    <QueryView q={c} rows={4} render={(d) => (
      <StaffPage title={d.full_name} hint={d.email} back={{ href: "/staff/customers", label: tr("ui.staff.customers.khachHang") }}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={tr("ui.staff.customers.tongNapDaGhi")} value={fmtMoney(d.funding_summary?.total_deposit ?? "0")} tone="up" />
          <Stat label={tr("ui.staff.customers.tongRutDaGhi")} value={fmtMoney(d.funding_summary?.total_withdrawal ?? "0")} tone="down" />
          <Stat label={tr("ui.staff.customers.yeuCauDangCho")} value={d.funding_summary?.pending_count ?? 0} tone={(d.funding_summary?.pending_count ?? 0) > 0 ? "warn" : undefined} href={`/staff/queue?status=pending&user_id=${d.id}`} />
          <Stat label={tr("ui.staff.customers.taiKhoanGiaoDich")} value={d.accounts?.length ?? 0} />
        </div>
        <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
          <Card>
            <h2 className="mb-3 text-sm font-semibold">{tr("ui.staff.customers.hoSo")}</h2>
            <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
              <dt className="text-muted">{tr("ui.staff.customers.maKhach")}</dt><dd>#{d.id}</dd>
              <dt className="text-muted">{tr("ui.staff.customers.dienThoai")}</dt><dd>{d.phone ?? "—"}</dd>
              <dt className="text-muted">{tr("ui.staff.customers.ibPhuTrach")}</dt><dd>{d.ib_user_id ? <Link className="text-brand-text hover:underline" href={`/staff/customers?ib=${d.ib_user_id}`}>{d.ib_name ?? `#${d.ib_user_id}`}</Link> : tr("ui.staff.customers.trucTiep")}</dd>
              <dt className="text-muted">{tr("ui.staff.customers.nhanVienCrm")}</dt><dd><AssignSupport id={d.id} current={d.assigned_to ?? null} name={d.assigned_name ?? null} /></dd>
              <dt className="text-muted">KYC</dt><dd><KycBadge s={d.kyc_status} /></dd>
              <dt className="text-muted">{tr("ui.staff.customers.mucRuiRo")}</dt><dd><RiskBadge s={d.risk_level} /></dd>
              <dt className="text-muted">{tr("ui.staff.customers.taoLuc")}</dt><dd>{fmtDateTime(d.created_at)}</dd>
              {d.note && <><dt className="text-muted">{tr("ui.staff.customers.ghiChu")}</dt><dd>{d.note}</dd></>}
            </dl>
            {(d.accounts?.length ?? 0) > 0 && (
              <ul className="mt-4 space-y-1 border-t border-line pt-3 text-sm">
                {d.accounts!.map((a) => <li key={a.id} className="flex justify-between"><span>#{a.id} · {(a as { mode?: string }).mode === "live" ? "Live" : "Demo"}</span><span className="text-muted">{a.currency} · 1:{a.leverage} · {a.status === "active" ? tr("ui.staff.customers.hoatDong") : a.status}</span></li>)}
              </ul>
            )}
          </Card>
          <Card>
            <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">{tr("ui.staff.customers.yeuCauNapRut")}</h2><Link className="text-sm text-brand-text hover:underline" href={`/staff/queue?user_id=${d.id}`}>{tr("ui.staff.customers.xemTatCa")}</Link></div>
            <QueryView q={fr} rows={3} empty={{ when: (x) => x.items.length === 0, title: tr("ui.staff.customers.khachChuaCoYeu") }} render={(x) => <FundingTable rows={x.items} compact />} />
          </Card>
        </div>
      </StaffPage>
    )} />
  );
}
