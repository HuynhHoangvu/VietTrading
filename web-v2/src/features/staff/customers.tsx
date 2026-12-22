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
import { useAssignCustomer, useStaffUsers } from "@/lib/api/staff";
import { flattenTree, useCreateCustomer, useCustomer, useCustomers, useFundingList, useIbTree } from "@/lib/api/crm";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { can, grantOf } from "@/lib/permissions";
import { FundingTable } from "./queue";
import { KycBadge, Pager, RiskBadge, StaffPage, Stat } from "./shared";

export function Customers() {
  const { role } = useAccount(), sp = useSearchParams(), router = useRouter(), path = usePathname();
  const ib = Number(sp.get("ib")) || undefined;
  const [text, setText] = useState(sp.get("q") ?? ""), [q, setQ] = useState(text), [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setQ(text); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  const list = useCustomers(q, ib, page);
  const tree = useIbTree(can(role, "ib.view"));
  const ibName = ib ? tree.data?.find((n) => n.user_id === ib)?.full_name ?? `IB #${ib}` : null;
  const scope = grantOf(role, "customers.view")?.scope;
  return (
    <StaffPage title="Khách hàng" hint={scope === "tree" ? "Bạn thấy khách của mình và của các IB cấp dưới." : scope === "assigned" ? "Bạn thấy khách được phân công cho mình." : "Toàn bộ khách hàng."}
      actions={can(role, "customers.create") ? <CreateCustomer /> : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 sm:max-w-sm">
          <span className="sr-only">Tìm theo tên hoặc email</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Tìm theo tên hoặc email" className="pl-9" type="search" />
        </label>
        {ibName && <span className="flex items-center gap-1 text-sm">Nhánh <Badge tone="brand">{ibName}</Badge><button className="min-h-11 px-1 text-brand-text hover:underline md:min-h-0" onClick={() => router.replace(path)}>Bỏ lọc</button></span>}
      </div>
      <Card>
        <QueryView q={list} rows={6} empty={{ when: (d) => d.items.length === 0, title: q ? `Không có khách nào khớp "${q}"` : "Chưa có khách hàng nào trong phạm vi của bạn" }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption="Danh sách khách hàng" rowKey={(c) => c.id} rows={d.items} cols={[
              { key: "name", label: "Khách hàng", primary: true, render: (c) => <Link href={`/staff/customers/${c.id}`} className="font-medium text-brand-text hover:underline">{c.full_name}</Link> },
              { key: "email", label: "Email", render: (c) => <span className="text-muted">{c.email}</span> },
              { key: "phone", label: "Điện thoại", render: (c) => c.phone ?? <span className="text-muted">—</span>, hideCard: true },
              { key: "ib", label: "IB phụ trách", render: (c) => c.ib_user_id ? (tree.data?.find((n) => n.user_id === c.ib_user_id)?.full_name ?? `#${c.ib_user_id}`) : <span className="text-muted">Trực tiếp</span> },
              { key: "asg", label: "Phụ trách", hideCard: true, render: (c) => c.assigned_to ? <span>CRM #{c.assigned_to}</span> : <span className="text-muted">Chưa phân công</span> },
              { key: "kyc", label: "KYC", render: (c) => <KycBadge s={c.kyc_status} /> },
              { key: "risk", label: "Rủi ro", render: (c) => <RiskBadge s={c.risk_level} /> },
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
    if (v.full_name.trim().length < 2) e.full_name = "Nhập họ tên.";
    if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) e.email = "Email chưa đúng định dạng.";
    if (v.password.length < 10 || !/[A-Za-z]/.test(v.password) || !/\d/.test(v.password)) e.password = "Mật khẩu tạm ít nhất 10 ký tự, có chữ và số.";
    if (Object.keys(e).length) { setErrs(e); return; }
    m.mutate({ full_name: v.full_name.trim(), email: v.email.trim().toLowerCase(), password: v.password, ...(v.phone.trim() ? { phone: v.phone.trim() } : {}), ...(pickIb && v.ib ? { ib_user_id: Number(v.ib) } : {}) }, {
      onSuccess: (c) => { toast({ title: `Đã tạo khách ${c.full_name}`, description: "Gửi mật khẩu tạm cho khách qua kênh riêng và nhắc đổi khi đăng nhập." }); setOpen(false); router.push(`/staff/customers/${c.id}`); },
      onError: (err) => { const f = friendly(err); setErrs({ ...f.fields, form: f.message }); },
    });
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}><UserPlus className="size-4" aria-hidden />Tạo khách hàng</Button>
      <DialogContent title="Tạo khách hàng" description="Hệ thống tạo hồ sơ khách và ví sổ cái. Mật khẩu tạm do bạn đặt, không gửi qua email.">
        <div className="space-y-3">
          <Field label="Họ tên" htmlFor="c-name" error={errs.full_name}><Input id="c-name" value={v.full_name} onChange={set("full_name")} invalid={!!errs.full_name} autoComplete="off" /></Field>
          <Field label="Email" htmlFor="c-email" error={errs.email}><Input id="c-email" type="email" value={v.email} onChange={set("email")} invalid={!!errs.email} autoComplete="off" /></Field>
          <Field label="Điện thoại (không bắt buộc)" htmlFor="c-phone"><Input id="c-phone" value={v.phone} onChange={set("phone")} inputMode="tel" /></Field>
          <Field label="Mật khẩu tạm" htmlFor="c-pw" error={errs.password} hint="Ít nhất 10 ký tự, có chữ và số."><Input id="c-pw" type="password" value={v.password} onChange={set("password")} invalid={!!errs.password} autoComplete="new-password" /></Field>
          {pickIb && (
            <Field label="IB phụ trách" htmlFor="c-ib">
              <select id="c-ib" value={v.ib} onChange={set("ib")} className="min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm">
                <option value="">Khách trực tiếp (không qua IB)</option>
                {flattenTree(tree.data ?? []).map((n) => <option key={n.user_id} value={n.user_id}>{"— ".repeat(n.path.length)}{n.full_name}</option>)}
              </select>
            </Field>
          )}
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose asChild><Button variant="outline">Huỷ</Button></DialogClose>
          <Button loading={m.isPending} onClick={submit}>Tạo</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AssignSupport({ id, current, name }: { id: number; current: number | null; name: string | null }) {
  const { role } = useAccount(), toast = useToast(), m = useAssignCustomer();
  const editable = can(role, "customers.assign");
  const staff = useStaffUsers("support", "", 1);
  if (!editable) return <>{name ?? "Chưa phân công"}</>;
  return (
    <select aria-label="Nhân viên CRM phụ trách" value={current ?? ""} disabled={m.isPending} className="min-h-9 max-w-full rounded-md border border-line bg-bg px-2 text-sm"
      onChange={(e) => m.mutate({ id, support_user_id: e.target.value ? Number(e.target.value) : null }, { onSuccess: () => toast({ title: "Đã cập nhật phân công" }), onError: (err) => toast({ title: "Chưa phân công được", description: friendly(err).message }) })}>
      <option value="">Chưa phân công</option>
      {(staff.data?.items ?? []).filter((u) => u.status === "active").map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
    </select>
  );
}

export function CustomerProfile({ id }: { id: number }) {
  const c = useCustomer(id);
  const fr = useFundingList({ user_id: id, page_size: 10 }, { enabled: c.isSuccess });
  return (
    <QueryView q={c} rows={4} render={(d) => (
      <StaffPage title={d.full_name} hint={d.email} back={{ href: "/staff/customers", label: "Khách hàng" }}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Tổng nạp đã ghi sổ" value={fmtMoney(d.funding_summary?.total_deposit ?? "0")} tone="up" />
          <Stat label="Tổng rút đã ghi sổ" value={fmtMoney(d.funding_summary?.total_withdrawal ?? "0")} tone="down" />
          <Stat label="Yêu cầu đang chờ" value={d.funding_summary?.pending_count ?? 0} tone={(d.funding_summary?.pending_count ?? 0) > 0 ? "warn" : undefined} href={`/staff/queue?status=pending&user_id=${d.id}`} />
          <Stat label="Tài khoản giao dịch" value={d.accounts?.length ?? 0} />
        </div>
        <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
          <Card>
            <h2 className="mb-3 text-sm font-semibold">Hồ sơ</h2>
            <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
              <dt className="text-muted">Mã khách</dt><dd>#{d.id}</dd>
              <dt className="text-muted">Điện thoại</dt><dd>{d.phone ?? "—"}</dd>
              <dt className="text-muted">IB phụ trách</dt><dd>{d.ib_user_id ? <Link className="text-brand-text hover:underline" href={`/staff/customers?ib=${d.ib_user_id}`}>{d.ib_name ?? `#${d.ib_user_id}`}</Link> : "Trực tiếp"}</dd>
              <dt className="text-muted">Nhân viên CRM</dt><dd><AssignSupport id={d.id} current={d.assigned_to ?? null} name={d.assigned_name ?? null} /></dd>
              <dt className="text-muted">KYC</dt><dd><KycBadge s={d.kyc_status} /></dd>
              <dt className="text-muted">Mức rủi ro</dt><dd><RiskBadge s={d.risk_level} /></dd>
              <dt className="text-muted">Tạo lúc</dt><dd>{fmtDateTime(d.created_at)}</dd>
              {d.note && <><dt className="text-muted">Ghi chú</dt><dd>{d.note}</dd></>}
            </dl>
            {(d.accounts?.length ?? 0) > 0 && (
              <ul className="mt-4 space-y-1 border-t border-line pt-3 text-sm">
                {d.accounts!.map((a) => <li key={a.id} className="flex justify-between"><span>#{a.id} · {(a as { mode?: string }).mode === "live" ? "Live" : "Demo"}</span><span className="text-muted">{a.currency} · 1:{a.leverage} · {a.status === "active" ? "Hoạt động" : a.status}</span></li>)}
              </ul>
            )}
          </Card>
          <Card>
            <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">Yêu cầu nạp/rút gần đây</h2><Link className="text-sm text-brand-text hover:underline" href={`/staff/queue?user_id=${d.id}`}>Xem tất cả</Link></div>
            <QueryView q={fr} rows={3} empty={{ when: (x) => x.items.length === 0, title: "Khách chưa có yêu cầu nạp/rút" }} render={(x) => <FundingTable rows={x.items} compact />} />
          </Card>
        </div>
      </StaffPage>
    )} />
  );
}
