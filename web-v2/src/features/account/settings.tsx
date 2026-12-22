"use client";
import { Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { accountMode, useAccount } from "@/lib/account";
import { useChangePassword, useRevokeOtherSessions, useUpdateProfile } from "@/lib/api/hooks";
import { friendly } from "@/lib/api/problem";
import { logout, reloadMe } from "@/lib/auth/session";
import { TIMEFRAMES } from "@/lib/charts/candles";
import { ROLE_LABEL } from "@/lib/permissions";
import { applyColors, setPref, usePrefs, type ColorScheme } from "@/lib/prefs";
import { setTheme, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { passwordRules, STRENGTH_LABEL, strength } from "@/features/auth/password";
import { OpenDemoCard } from "./open-demo";
import { SecurityExtra } from "./security-extra";
import { ResetDemo } from "./reset-demo";

const Seg = <T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) => (
  <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-md border border-line p-1">
    {options.map((o) => <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)} className={cn("min-h-9 rounded-sm px-3 text-sm md:min-h-8", value === o.v ? "bg-brand text-on-brand" : "text-muted hover:text-fg")}>{o.label}</button>)}
  </div>
);
const Row = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-0">
    <div className="min-w-0"><div className="text-sm font-medium">{title}</div>{hint && <p className="text-xs text-muted">{hint}</p>}</div>
    {children}
  </div>
);

function Profile() {
  const { user, role } = useAccount(), toast = useToast(), m = useUpdateProfile();
  const [name, setName] = useState(user?.full_name ?? ""), [phone, setPhone] = useState(user?.phone ?? ""), [errs, setErrs] = useState<Record<string, string>>({});
  useEffect(() => { setName(user?.full_name ?? ""); setPhone(user?.phone ?? ""); }, [user?.full_name, user?.phone]);
  const dirty = name.trim() !== (user?.full_name ?? "") || phone.trim() !== (user?.phone ?? "");
  const save = (e: React.FormEvent) => {
    e.preventDefault(); setErrs({});
    m.mutate({ full_name: name.trim(), phone: phone.trim() }, {
      onSuccess: async () => { await reloadMe(); toast({ title: "Đã lưu hồ sơ" }); },
      onError: (er) => { const f = friendly(er); setErrs(f.fields); toast({ title: "Chưa lưu được", description: f.message, tone: "error" }); },
    });
  };
  return (
    <Card>
      <form onSubmit={save} className="grid gap-4 sm:max-w-md" aria-label="Hồ sơ">
        <Field label="Họ tên" htmlFor="st-name" error={errs.full_name}><Input id="st-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" invalid={!!errs.full_name} /></Field>
        <Field label="Số điện thoại" htmlFor="st-phone" error={errs.phone} hint="Không bắt buộc. Để trống để xoá."><Input id="st-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" invalid={!!errs.phone} /></Field>
        <Field label="Email" htmlFor="st-email" hint="Email là tên đăng nhập, không đổi được ở đây."><Input id="st-email" value={user?.email ?? ""} readOnly disabled /></Field>
        <Field label="Vai trò" htmlFor="st-role"><Input id="st-role" value={role ? ROLE_LABEL[role] : (user?.role ?? "")} readOnly disabled /></Field>
        <div><Button type="submit" disabled={!dirty || name.trim().length < 2} loading={m.isPending}>Lưu thay đổi</Button></div>
      </form>
    </Card>
  );
}

function Security() {
  const { user } = useAccount(), toast = useToast(), pw = useChangePassword(), others = useRevokeOtherSessions();
  const [cur, setCur] = useState(""), [next, setNext] = useState(""), [again, setAgain] = useState(""), [errs, setErrs] = useState<Record<string, string>>({});
  const rules = passwordRules(next, user?.email ?? ""), s = strength(next, user?.email ?? "");
  const ok = !!cur && rules.every((r) => r.ok) && next === again;
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); setErrs({});
    pw.mutate({ current_password: cur, new_password: next }, {
      onSuccess: () => { setCur(""); setNext(""); setAgain(""); toast({ title: "Đã đổi mật khẩu", description: "Các thiết bị khác đã bị đăng xuất." }); },
      onError: (er) => { const f = friendly(er); setErrs(f.code === "invalid_current_password" ? { current: f.message, ...f.fields } : f.fields); toast({ title: "Chưa đổi được mật khẩu", description: f.message, tone: "error" }); },
    });
  };
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="mb-3 text-sm font-semibold">Đổi mật khẩu</h2>
        <form onSubmit={submit} className="grid gap-4 sm:max-w-md" aria-label="Đổi mật khẩu">
          <Field label="Mật khẩu hiện tại" htmlFor="st-cur" error={errs.current}><Input id="st-cur" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" invalid={!!errs.current} /></Field>
          <Field label="Mật khẩu mới" htmlFor="st-new" error={errs.new_password}><Input id="st-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" invalid={!!errs.new_password} /></Field>
          {next && (
            <div className="-mt-2 space-y-1 text-xs" aria-live="polite">
              <div className="text-muted">Độ mạnh: {STRENGTH_LABEL[s]}</div>
              <ul className="space-y-0.5">{rules.map((r) => <li key={r.id} className={r.ok ? "text-up" : "text-muted"}>{r.ok ? "✓" : "○"} {r.label}</li>)}</ul>
            </div>
          )}
          <Field label="Nhập lại mật khẩu mới" htmlFor="st-again" error={again && next !== again ? "Hai mật khẩu chưa giống nhau." : undefined}><Input id="st-again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></Field>
          <div><Button type="submit" disabled={!ok} loading={pw.isPending}>Đổi mật khẩu</Button></div>
        </form>
      </Card>
      <Card>
        <Row title="Thiết bị đang đăng nhập" hint="Đăng xuất mọi nơi khác, chỉ giữ thiết bị này.">
          <Button variant="outline" loading={others.isPending} onClick={() => others.mutate(undefined, { onSuccess: (r) => toast({ title: r.revoked ? `Đã đăng xuất ${r.revoked} thiết bị khác` : "Không có thiết bị nào khác đang đăng nhập" }), onError: (e) => toast({ title: "Chưa thực hiện được", description: friendly(e).message, tone: "error" }) })}>Đăng xuất thiết bị khác</Button>
        </Row>
      </Card>
      <SecurityExtra role={user?.role} />
    </div>
  );
}

function Appearance() {
  const theme = useTheme(), prefs = usePrefs();
  useEffect(() => { applyColors(prefs.colors); }, [prefs.colors]);
  return (
    <Card>
      <Row title="Chế độ màu" hint={`Đang dùng chế độ ${theme === "dark" ? "tối" : "sáng"}.`}>
        <Button variant="outline" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}Chuyển sang {theme === "dark" ? "sáng" : "tối"}</Button>
      </Row>
      <Row title="Màu tăng / giảm" hint="Biểu đồ đang mở cần tải lại trang để đổi màu nến.">
        <Seg<ColorScheme> label="Màu tăng giảm" value={prefs.colors} onChange={(v) => setPref("colors", v)} options={[{ v: "normal", label: "Xanh tăng, đỏ giảm" }, { v: "reverse", label: "Đỏ tăng, xanh giảm" }]} />
      </Row>
      <Row title="Khung thời gian mặc định" hint="Dùng khi mở biểu đồ giao dịch.">
        <Seg label="Khung thời gian mặc định" value={prefs.tf} onChange={(v) => setPref("tf", v)} options={TIMEFRAMES.map((t) => ({ v: t, label: t }))} />
      </Row>
    </Card>
  );
}

function Accounts() {
  const { accounts, account, role, setAccountId } = useAccount();
  if (!accounts.length) return <Card><p className="text-sm text-muted">{role === "client" ? "Bạn chưa có tài khoản giao dịch." : "Nhân viên không có tài khoản giao dịch."}</p></Card>;
  return (
    <div className="space-y-4">
      <Card>
        <ul className="divide-y divide-line">
          {accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid={`acct-${a.id}`}>
              <div className="flex items-center gap-2"><span className="font-medium">#{a.id}</span><Badge>{accountMode(a) === "live" ? "Live" : "Demo"}</Badge><span className="text-muted">{a.currency}</span>{a.id === account?.id && <span className="text-xs text-brand-text">đang chọn</span>}</div>
              {a.id !== account?.id && <Button size="sm" variant="outline" onClick={() => setAccountId(a.id)}>Chọn tài khoản này</Button>}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">Toàn bộ là mô phỏng: số dư Demo là tiền ảo, Live nạp qua cổng thanh toán thử nghiệm.</p>
      </Card>
      <OpenDemoCard />
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">Nạp, nhận tiền ảo và xem sao kê nằm ở trang Ví.</div>
        <div className="flex items-center gap-3"><ResetDemo /><Button asChild variant="outline"><Link href="/wallet">Mở Ví</Link></Button></div>
      </Card>
    </div>
  );
}

export function Settings() {
  const { role } = useAccount();
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 md:p-6">
      <div className="flex items-center justify-between gap-2"><h1 className="text-xl font-bold">Cài đặt</h1><Button variant="outline" onClick={() => void logout()}>Đăng xuất</Button></div>
      <Tabs defaultValue="profile">
        <TabsList aria-label="Nhóm cài đặt">
          <TabsTrigger value="profile">Hồ sơ</TabsTrigger>
          <TabsTrigger value="security">Bảo mật</TabsTrigger>
          <TabsTrigger value="appearance">Giao diện</TabsTrigger>
          {role === "client" && <TabsTrigger value="accounts">Tài khoản giao dịch</TabsTrigger>}
        </TabsList>
        <TabsContent value="profile"><Profile /></TabsContent>
        <TabsContent value="security"><Security /></TabsContent>
        <TabsContent value="appearance"><Appearance /></TabsContent>
        {role === "client" && <TabsContent value="accounts"><Accounts /></TabsContent>}
      </Tabs>
    </div>
  );
}
