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
import { ROLE_LABEL, isRole } from "@/lib/permissions";
import { Pager, StaffPage } from "./shared";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
const roleLabel = (r: string) => (isRole(r) ? ROLE_LABEL[r] : r);

export function Users() {
  const { user } = useAccount(), toast = useToast(), patch = usePatchStaff();
  const [role, setRole] = useState(""), [text, setText] = useState(""), [q, setQ] = useState(""), [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setQ(text); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  const list = useStaffUsers(role, q, page);
  const change = (u: StaffUser, body: { role?: "admin" | "manager" | "support" | "risk"; status?: "active" | "locked" }, ok: string) =>
    patch.mutate({ id: u.id, body }, { onSuccess: () => toast({ title: ok }), onError: (e) => toast({ title: "Chưa đổi được", description: friendly(e).message }) });
  return (
    <StaffPage title="Nhân viên" hint="Tạo, đổi vai trò, khóa hoặc mở nhân viên. Khóa có hiệu lực ngay, mọi thay đổi được ghi vào nhật ký kiểm toán." actions={<CreateStaff />}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 sm:max-w-sm">
          <span className="sr-only">Tìm theo tên hoặc email</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Tìm theo tên hoặc email" className="pl-9" type="search" />
        </label>
        <select aria-label="Lọc theo vai trò" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }} className={`${SELECT} sm:w-48`}>
          <option value="">Mọi vai trò</option>
          {["admin", "manager", "ib", "support", "risk"].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </select>
      </div>
      <Card>
        <QueryView q={list} rows={5} empty={{ when: (d) => d.items.length === 0, title: "Không có nhân viên nào khớp" }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption="Danh sách nhân viên" rowKey={(u) => u.id} rows={d.items} cols={[
              { key: "name", label: "Nhân viên", primary: true, render: (u) => <span className="font-medium">{u.full_name}</span> },
              { key: "email", label: "Email", render: (u) => <span className="text-muted">{u.email}</span> },
              { key: "role", label: "Vai trò", render: (u) => u.id === user?.id || u.role === "ib" ? <Badge tone="brand">{roleLabel(u.role)}</Badge> : (
                <select aria-label={`Vai trò của ${u.full_name}`} value={u.role} onChange={(e) => change(u, { role: e.target.value as "admin" | "manager" | "support" | "risk" }, "Đã đổi vai trò")} className="min-h-9 rounded-md border border-line bg-bg px-2 text-sm">
                  {["admin", "manager", "support", "risk"].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                </select>) },
              { key: "st", label: "Trạng thái", render: (u) => <Badge tone={u.status === "active" ? "up" : "down"}>{u.status === "active" ? "Hoạt động" : u.status === "locked" ? "Đã khóa" : "Đã đóng"}</Badge> },
              { key: "at", label: "Tạo lúc", render: (u) => <span className="text-muted">{fmtDateTime(u.created_at)}</span>, hideCard: true },
              { key: "act", label: "", align: "right", render: (u) => u.id === user?.id ? <span className="text-xs text-muted" title="Không tự khóa chính mình">Bạn</span> : (
                <Button variant="outline" size="sm" disabled={u.status === "closed"} onClick={() => change(u, { status: u.status === "active" ? "locked" : "active" }, u.status === "active" ? "Đã khóa" : "Đã mở khóa")}>{u.status === "active" ? "Khóa" : "Mở khóa"}</Button>) },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>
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
    if (v.full_name.trim().length < 2) e.full_name = "Nhập họ tên.";
    if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) e.email = "Email chưa đúng định dạng.";
    if (v.password.length < 10 || !/[A-Za-z]/.test(v.password) || !/\d/.test(v.password)) e.password = "Mật khẩu tạm ít nhất 10 ký tự, có chữ và số.";
    if (v.role === "ib" && !/^\d+(\.\d+)?$/.test(v.rebate)) e.rebate = "Nhập rebate mỗi lot (số).";
    if (Object.keys(e).length) { setErrs(e); return; }
    m.mutate({ full_name: v.full_name.trim(), email: v.email.trim().toLowerCase(), password: v.password, role: v.role as "admin", ...(v.role === "ib" ? { rebate_per_lot: v.rebate } : {}) }, {
      onSuccess: (u) => { toast({ title: `Đã tạo ${u.full_name}`, description: v.role === "ib" ? "IB mới có mã giới thiệu riêng, xem ở trang Cây IB." : "Gửi mật khẩu tạm qua kênh riêng và nhắc đổi khi đăng nhập." }); setOpen(false); setV({ full_name: "", email: "", password: "", role: "support", rebate: "" }); },
      onError: (err) => { const f = friendly(err); setErrs({ ...f.fields, form: f.message }); },
    });
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}><UserPlus className="size-4" aria-hidden />Tạo nhân viên</Button>
      <DialogContent title="Tạo nhân viên" description="Chọn đúng vai trò: quyền của vai trò được áp dụng ngay ở API.">
        <div className="space-y-3">
          <Field label="Họ tên" htmlFor="s-name" error={errs.full_name}><Input id="s-name" value={v.full_name} onChange={set("full_name")} invalid={!!errs.full_name} autoComplete="off" /></Field>
          <Field label="Email" htmlFor="s-email" error={errs.email}><Input id="s-email" type="email" value={v.email} onChange={set("email")} invalid={!!errs.email} autoComplete="off" /></Field>
          <Field label="Vai trò" htmlFor="s-role"><select id="s-role" value={v.role} onChange={set("role")} className={SELECT}>{["support", "risk", "manager", "ib", "admin"].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</select></Field>
          {v.role === "ib" && <Field label="Rebate mỗi lot (USD)" htmlFor="s-rebate" error={errs.rebate}><Input id="s-rebate" inputMode="decimal" value={v.rebate} onChange={set("rebate")} invalid={!!errs.rebate} /></Field>}
          <Field label="Mật khẩu tạm" htmlFor="s-pw" error={errs.password} hint="Ít nhất 10 ký tự, có chữ và số."><Input id="s-pw" type="password" value={v.password} onChange={set("password")} invalid={!!errs.password} autoComplete="new-password" /></Field>
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">Huỷ</Button></DialogClose><Button loading={m.isPending} onClick={submit}>Tạo</Button></div>
      </DialogContent>
    </Dialog>
  );
}
