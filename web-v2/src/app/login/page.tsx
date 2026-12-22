"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { AuthShell } from "@/features/auth/auth-shell";
import { GoogleButton, OrDivider } from "@/features/auth/google-button";
import { PasswordInput } from "@/features/auth/password-input";
import { friendly } from "@/lib/api/problem";
import { bootstrap, login, loginWithCode, useSession } from "@/lib/auth/session";
import { MOCK_ENABLED } from "@/lib/config";
import { homeFor, isRole } from "@/lib/permissions";

export default function LoginPage() {
  const router = useRouter(), s = useSession();
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [fields, setFields] = useState<Record<string, string>>({});
  const [google, setGoogle] = useState(false), [mfa, setMfa] = useState<string | null>(null);
  useEffect(() => { void bootstrap(); }, []);
  useEffect(() => { if (s.status === "authenticated") router.replace(next() ?? homeFor(isRole(s.user?.role) ? s.user.role : null)); }, [s, router]);
  useEffect(() => { // kết quả đăng nhập Google: callback chuyển về /login?google=1 hoặc ?error=<mã>
    const q = new URLSearchParams(window.location.search), e = q.get("error");
    setGoogle(q.get("google") === "1");
    if (e) setErr(friendly({ status: 400, code: e }).message);
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), email = String(f.get("email") ?? "").trim(), password = String(f.get("password") ?? "");
    const fe: Record<string, string> = {};
    if (!email) fe.email = "Vui lòng nhập email"; else if (!/^\S+@\S+\.\S+$/.test(email)) fe.email = "Email chưa đúng định dạng";
    if (!password) fe.password = "Vui lòng nhập mật khẩu"; else if (password.length < 8) fe.password = "Mật khẩu tối thiểu 8 ký tự";
    setFields(fe); setErr(null);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try { const r = await login(email, password); if ("mfaToken" in r) setMfa(r.mfaToken); } catch (x) { const m = friendly(x); setErr(m.message); setFields(m.fields); } finally { setBusy(false); }
  }
  async function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null);
    const code = String(new FormData(e.currentTarget).get("code") ?? "").trim();
    if (code.length < 6) { setErr("Nhập mã 6 số hoặc mã khôi phục."); return; }
    setBusy(true);
    try { await loginWithCode(mfa as string, code); } catch (x) { const m = friendly(x); setErr(m.message); if (/mfa_expired/.test(String((x as { code?: string }).code))) setMfa(null); } finally { setBusy(false); }
  }
  if (mfa) return (
    <AuthShell title="Xác thực hai bước" subtitle="Nhập mã 6 số từ ứng dụng xác thực, hoặc một mã khôi phục." footer={<button type="button" className="font-medium text-brand-text hover:underline" onClick={() => { setMfa(null); setErr(null); }}>Quay lại đăng nhập</button>}>
      {err && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{err}</p>}
      <form onSubmit={submitCode} noValidate className="space-y-4" aria-label="Xác thực hai bước">
        <Field label="Mã xác thực" htmlFor="code"><Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={20} /></Field>
        <Button type="submit" className="w-full" loading={busy || s.status === "authenticated"}>Xác nhận</Button>
      </form>
    </AuthShell>
  );
  return (
    <AuthShell title="Đăng nhập" subtitle="Chào mừng quay lại. Đăng nhập để tiếp tục giao dịch." footer={<>Chưa có tài khoản? <Link href="/register" className="font-medium text-brand-text underline-offset-4 hover:underline">Tạo tài khoản</Link></>}>
      {err && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{err}</p>}
      {google && !err && <p role="status" className="rounded-md border border-line px-3 py-2 text-sm text-muted">Đang đăng nhập bằng Google...</p>}
      <GoogleButton />
      <OrDivider />
      <form method="post" onSubmit={submit} noValidate className="space-y-4" aria-label="Đăng nhập">
        <Field label="Email" htmlFor="email" error={fields.email}>
          <Input id="email" name="email" type="email" autoComplete="username" inputMode="email" invalid={!!fields.email} aria-describedby={fields.email ? "email-error" : undefined} />
        </Field>
        <Field label="Mật khẩu" htmlFor="password" error={fields.password}>
          <PasswordInput id="password" autoComplete="current-password" invalid={!!fields.password} />
        </Field>
        <p className="-mt-2 text-right text-sm"><Link href="/forgot-password" className="text-brand-text hover:underline">Quên mật khẩu?</Link></p>
        <Button type="submit" className="w-full" loading={busy || s.status === "authenticated"}>Đăng nhập</Button>
      </form>
      {MOCK_ENABLED && <p className="text-xs text-muted">Dữ liệu giả: dùng client@demo.vn (khách), manager@demo.vn, risk@demo.vn... với mật khẩu bất kỳ từ 8 ký tự.</p>}
    </AuthShell>
  );
}
/** Địa chỉ cần quay lại sau đăng nhập (chỉ đường dẫn nội bộ, chống chuyển hướng ra ngoài). */
function next(): string | null { const n = new URLSearchParams(window.location.search).get("next"); return n && n.startsWith("/") && !n.startsWith("//") ? n : null; }
