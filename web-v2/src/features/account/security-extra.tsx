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
import { tr } from "@/i18n/runtime";

function TwoFactor({ on, left }: { on: boolean; left: number }) {
  const toast = useToast(), setup = useMfaSetup(), enable = useMfaEnable(), disable = useMfaDisable();
  const [code, setCode] = useState(""), [pw, setPw] = useState(""), [codes, setCodes] = useState<string[] | null>(null), [err, setErr] = useState<string | null>(null), [asking, setAsking] = useState(false);
  const fail = (x: unknown) => setErr(friendly(x).message);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-semibold">{tr("ui.account.securityExtra.xacThucHaiBuoc")} <Hint text={tr("ui.account.securityExtra.ngoaiMatKhauBan")} /></h2><p className="text-xs text-muted">{tr("ui.account.securityExtra.dungUngDungNhu")}</p></div>
        {on ? <Badge tone="up">{tr("ui.account.securityExtra.dangBat")}</Badge> : <Badge>{tr("ui.account.securityExtra.chuaBat")}</Badge>}
      </div>
      {codes && (
        <div role="status" className="mt-3 rounded-md border border-line p-3 text-sm">
          <p className="font-medium">{tr("ui.account.securityExtra.luuMaKhoiPhuc", { length: codes.length })}</p>
          <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs sm:grid-cols-4">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <Button className="mt-3" size="sm" variant="outline" onClick={() => setCodes(null)}>{tr("ui.account.securityExtra.toiDaLuu")}</Button>
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-sm text-down">{err}</p>}
      {!on && !setup.data && !codes && <div className="mt-3"><Button loading={setup.isPending} onClick={() => { setErr(null); setup.mutate(undefined, { onError: fail }); }}>{tr("ui.account.securityExtra.batDauThietLap")}</Button></div>}
      {!on && setup.data && (
        <div className="mt-3 space-y-3 text-sm">
          <p>{tr("ui.account.securityExtra.1TrongUngDung")}</p>
          <p className="break-all rounded-md bg-bg-alt px-3 py-2 font-mono" data-testid="totp-secret">{setup.data.secret}</p>
          <a className="text-brand-text underline" href={setup.data.otpauth_url}>{tr("ui.account.securityExtra.moTrongUngDung")}</a>
          <p>{tr("ui.account.securityExtra.2NhapMa6")}</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={tr("ui.account.securityExtra.ma6So")} htmlFor="mfa-code"><Input id="mfa-code" value={code} inputMode="numeric" maxLength={6} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="w-32" /></Field>
            <Button loading={enable.isPending} disabled={code.length !== 6} onClick={() => { setErr(null); enable.mutate(code, { onSuccess: (r) => { setCodes(r.recovery_codes); setCode(""); setup.reset(); toast({ title: tr("ui.account.securityExtra.daBatXacThuc"), description: tr("ui.account.securityExtra.cacThietBiKhac") }); }, onError: fail }); }}>{tr("ui.account.securityExtra.bat2fa")}</Button>
          </div>
        </div>
      )}
      {on && !codes && (asking ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label={tr("ui.account.securityExtra.matKhau")} htmlFor="mfa-pw"><Input id="mfa-pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" className="w-48" /></Field>
          <Field label={tr("ui.account.securityExtra.ma6SoHoac")} htmlFor="mfa-off"><Input id="mfa-off" value={code} onChange={(e) => setCode(e.target.value)} className="w-48" /></Field>
          <Button variant="sell" loading={disable.isPending} disabled={!pw || code.length < 6} onClick={() => { setErr(null); disable.mutate({ password: pw, code }, { onSuccess: () => { setAsking(false); setPw(""); setCode(""); toast({ title: tr("ui.account.securityExtra.daTatXacThuc") }); }, onError: fail }); }}>{tr("ui.account.securityExtra.tat2fa")}</Button>
        </div>
      ) : <div className="mt-3 flex items-center gap-3"><Button variant="outline" onClick={() => setAsking(true)}>{tr("ui.account.securityExtra.tat2fa")}</Button><span className="text-xs text-muted">{tr("ui.account.securityExtra.conMaKhoiPhuc", { left })}</span></div>)}
    </Card>
  );
}

function EmailCard({ verified, mail }: { verified: boolean; mail: boolean }) {
  const toast = useToast(), ver = useVerifyRequest(), chg = useChangeEmail();
  const [email, setEmail] = useState(""), [pw, setPw] = useState(""), [err, setErr] = useState<string | null>(null);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-semibold">Email</h2><p className="text-xs text-muted">{mail ? tr("ui.account.securityExtra.thuXacMinhVa") : tr("ui.account.securityExtra.mayChuChuaCau")}</p></div>
        {verified ? <Badge tone="up">{tr("ui.account.securityExtra.daXacMinh")}</Badge> : <Badge tone="warn">{tr("ui.account.securityExtra.chuaXacMinh")}</Badge>}
      </div>
      {!verified && <div className="mt-3"><Button variant="outline" loading={ver.isPending} onClick={() => ver.mutate(undefined, { onSuccess: () => toast({ title: tr("ui.account.securityExtra.daGuiLienKet"), description: mail ? tr("ui.account.securityExtra.kiemTraHopThu") : tr("ui.account.securityExtra.mayChuChuaGui") }), onError: (x) => setErr(friendly(x).message) })}>{tr("ui.account.securityExtra.guiThuXacMinh")}</Button></div>}
      <form className="mt-4 flex flex-wrap items-end gap-2" aria-label={tr("ui.account.securityExtra.doiEmail")} onSubmit={(e) => { e.preventDefault(); setErr(null); chg.mutate({ new_email: email, password: pw }, { onSuccess: () => { setEmail(""); setPw(""); toast({ title: tr("ui.account.securityExtra.daGuiLienKet2"), description: tr("ui.account.securityExtra.emailChiDoiSau") }); }, onError: (x) => setErr(friendly(x).message) }); }}>
        <Field label={tr("ui.account.securityExtra.emailMoi")} htmlFor="new-email"><Input id="new-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-60" /></Field>
        <Field label={tr("ui.account.securityExtra.matKhauHienTai")} htmlFor="new-email-pw"><Input id="new-email-pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" className="w-48" /></Field>
        <Button type="submit" variant="outline" loading={chg.isPending} disabled={!email || !pw}>{tr("ui.account.securityExtra.doiEmail")}</Button>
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
      <h2 className="text-sm font-semibold text-down">{tr("ui.account.securityExtra.xoaTaiKhoan")}</h2>
      <p className="mt-1 text-xs text-muted">{tr("ui.account.securityExtra.hoSoBiAn")}</p>
      {!open ? <div className="mt-3"><Button variant="outline" onClick={() => setOpen(true)}>{tr("ui.account.securityExtra.xoaTaiKhoan")}</Button></div> : (
        <form className="mt-3 flex flex-wrap items-end gap-2" aria-label={tr("ui.account.securityExtra.xoaTaiKhoan")} onSubmit={(e) => { e.preventDefault(); setErr(null); del.mutate(pw, { onSuccess: () => expire(), onError: (x) => setErr(friendly(x).message) }); }}>
          <Field label={tr("ui.account.securityExtra.nhapMatKhauDe")} htmlFor="del-pw"><Input id="del-pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" className="w-56" /></Field>
          <Button type="submit" variant="sell" loading={del.isPending} disabled={!pw}>{tr("ui.account.securityExtra.xoaVinhVien")}</Button>
          <Button type="button" variant="ghost" onClick={() => { setOpen(false); setPw(""); setErr(null); }}>{tr("ui.account.securityExtra.huy")}</Button>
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
