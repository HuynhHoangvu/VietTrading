"use client";
import { Hint } from "@/components/ui/hint";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { friendly } from "@/lib/api/problem";
import { useChangeEmail, useDeleteAccount, useMfaDisable, useMfaEnable, useMfaSetup, useSecurityState, useVerifyRequest } from "@/lib/api/security";
import { expire } from "@/lib/auth/session";

function TwoFactor({ on, left }: { on: boolean; left: number }) {
  const toast = useToast(), setup = useMfaSetup(), enable = useMfaEnable(), disable = useMfaDisable();
  const [code, setCode] = useState(""), [pw, setPw] = useState(""), [codes, setCodes] = useState<string[] | null>(null), [err, setErr] = useState<string | null>(null), [asking, setAsking] = useState(false);
  const fail = (x: unknown) => setErr(friendly(x).message);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-semibold">Xác thực hai bước (TOTP) <Hint text="Ngoài mật khẩu, bạn nhập thêm mã 6 số đổi mỗi 30 giây từ ứng dụng xác thực. Lộ mật khẩu vẫn chưa vào được tài khoản." /></h2><p className="text-xs text-muted">Dùng ứng dụng như Google Authenticator hoặc Authy. Khi đăng nhập cần thêm mã 6 số.</p></div>
        {on ? <Badge tone="up">Đang bật</Badge> : <Badge>Chưa bật</Badge>}
      </div>
      {codes && (
        <div role="status" className="mt-3 rounded-md border border-line p-3 text-sm">
          <p className="font-medium">Lưu {codes.length} mã khôi phục này ngay. Chúng chỉ hiện một lần, mỗi mã dùng được một lần.</p>
          <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs sm:grid-cols-4">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <Button className="mt-3" size="sm" variant="outline" onClick={() => setCodes(null)}>Tôi đã lưu</Button>
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-sm text-down">{err}</p>}
      {!on && !setup.data && !codes && <div className="mt-3"><Button loading={setup.isPending} onClick={() => { setErr(null); setup.mutate(undefined, { onError: fail }); }}>Bắt đầu thiết lập</Button></div>}
      {!on && setup.data && (
        <div className="mt-3 space-y-3 text-sm">
          <p>1. Trong ứng dụng xác thực, thêm tài khoản bằng khoá sau (nhập tay) hoặc mở liên kết trên điện thoại.</p>
          <p className="break-all rounded-md bg-bg-alt px-3 py-2 font-mono" data-testid="totp-secret">{setup.data.secret}</p>
          <a className="text-brand-text underline" href={setup.data.otpauth_url}>Mở trong ứng dụng xác thực</a>
          <p>2. Nhập mã 6 số hiện trong ứng dụng để xác nhận.</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Mã 6 số" htmlFor="mfa-code"><Input id="mfa-code" value={code} inputMode="numeric" maxLength={6} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="w-32" /></Field>
            <Button loading={enable.isPending} disabled={code.length !== 6} onClick={() => { setErr(null); enable.mutate(code, { onSuccess: (r) => { setCodes(r.recovery_codes); setCode(""); setup.reset(); toast({ title: "Đã bật xác thực hai bước", description: "Các thiết bị khác đã bị đăng xuất." }); }, onError: fail }); }}>Bật 2FA</Button>
          </div>
        </div>
      )}
      {on && !codes && (asking ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Mật khẩu" htmlFor="mfa-pw"><Input id="mfa-pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" className="w-48" /></Field>
          <Field label="Mã 6 số hoặc mã khôi phục" htmlFor="mfa-off"><Input id="mfa-off" value={code} onChange={(e) => setCode(e.target.value)} className="w-48" /></Field>
          <Button variant="sell" loading={disable.isPending} disabled={!pw || code.length < 6} onClick={() => { setErr(null); disable.mutate({ password: pw, code }, { onSuccess: () => { setAsking(false); setPw(""); setCode(""); toast({ title: "Đã tắt xác thực hai bước" }); }, onError: fail }); }}>Tắt 2FA</Button>
        </div>
      ) : <div className="mt-3 flex items-center gap-3"><Button variant="outline" onClick={() => setAsking(true)}>Tắt 2FA</Button><span className="text-xs text-muted">Còn {left} mã khôi phục</span></div>)}
    </Card>
  );
}

function EmailCard({ verified, mail }: { verified: boolean; mail: boolean }) {
  const toast = useToast(), ver = useVerifyRequest(), chg = useChangeEmail();
  const [email, setEmail] = useState(""), [pw, setPw] = useState(""), [err, setErr] = useState<string | null>(null);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-semibold">Email</h2><p className="text-xs text-muted">{mail ? "Thư xác minh và đổi email được gửi qua máy chủ thư." : "Máy chủ chưa cấu hình gửi thư: các liên kết xác minh chưa được gửi."}</p></div>
        {verified ? <Badge tone="up">Đã xác minh</Badge> : <Badge tone="warn">Chưa xác minh</Badge>}
      </div>
      {!verified && <div className="mt-3"><Button variant="outline" loading={ver.isPending} onClick={() => ver.mutate(undefined, { onSuccess: () => toast({ title: "Đã gửi liên kết xác minh", description: mail ? "Kiểm tra hộp thư." : "Máy chủ chưa gửi thư thật." }), onError: (x) => setErr(friendly(x).message) })}>Gửi thư xác minh</Button></div>}
      <form className="mt-4 flex flex-wrap items-end gap-2" aria-label="Đổi email" onSubmit={(e) => { e.preventDefault(); setErr(null); chg.mutate({ new_email: email, password: pw }, { onSuccess: () => { setEmail(""); setPw(""); toast({ title: "Đã gửi liên kết xác nhận tới email mới", description: "Email chỉ đổi sau khi bạn bấm liên kết." }); }, onError: (x) => setErr(friendly(x).message) }); }}>
        <Field label="Email mới" htmlFor="new-email"><Input id="new-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-60" /></Field>
        <Field label="Mật khẩu hiện tại" htmlFor="new-email-pw"><Input id="new-email-pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" className="w-48" /></Field>
        <Button type="submit" variant="outline" loading={chg.isPending} disabled={!email || !pw}>Đổi email</Button>
      </form>
      {err && <p role="alert" className="mt-2 text-sm text-down">{err}</p>}
    </Card>
  );
}

function Danger({ role }: { role: string | undefined }) {
  const del = useDeleteAccount(), [open, setOpen] = useState(false), [pw, setPw] = useState(""), [err, setErr] = useState<string | null>(null);
  if (role !== "client") return null;
  return (
    <Card>
      <h2 className="text-sm font-semibold text-down">Xoá tài khoản</h2>
      <p className="mt-1 text-xs text-muted">Hồ sơ bị ẩn danh và đóng. Sổ cái và lịch sử giao dịch được giữ nguyên theo quy định. Cần đóng hết vị thế, huỷ yêu cầu nạp/rút đang chờ và rút hết tiền live trước.</p>
      {!open ? <div className="mt-3"><Button variant="outline" onClick={() => setOpen(true)}>Xoá tài khoản</Button></div> : (
        <form className="mt-3 flex flex-wrap items-end gap-2" aria-label="Xoá tài khoản" onSubmit={(e) => { e.preventDefault(); setErr(null); del.mutate(pw, { onSuccess: () => expire(), onError: (x) => setErr(friendly(x).message) }); }}>
          <Field label="Nhập mật khẩu để xác nhận" htmlFor="del-pw"><Input id="del-pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" className="w-56" /></Field>
          <Button type="submit" variant="sell" loading={del.isPending} disabled={!pw}>Xoá vĩnh viễn</Button>
          <Button type="button" variant="ghost" onClick={() => { setOpen(false); setPw(""); setErr(null); }}>Huỷ</Button>
        </form>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-down">{err}</p>}
    </Card>
  );
}

/** Các thẻ bảo mật mở rộng trong Cài đặt: 2FA, email, xoá tài khoản. */
export function SecurityExtra({ role }: { role: string | undefined }) {
  const q = useSecurityState();
  return (
    <QueryView q={q} rows={2} render={(s) => <><TwoFactor on={s.two_factor} left={s.recovery_codes_left} /><EmailCard verified={s.email_verified} mail={s.mail_enabled} /><Danger role={role} /></>} />
  );
}
