"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { AuthShell } from "@/features/auth/auth-shell";
import { PasswordInput } from "@/features/auth/password-input";
import { friendly } from "@/lib/api/problem";
import { resetPassword } from "@/lib/api/security";

export default function ResetPage() {
  const [token, setToken] = useState(""), [busy, setBusy] = useState(false), [done, setDone] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => { setToken(new URLSearchParams(window.location.search).get("token") ?? ""); }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null);
    const f = new FormData(e.currentTarget), pw = String(f.get("password") ?? ""), again = String(f.get("again") ?? "");
    if (pw.length < 10) { setErr("Mật khẩu tối thiểu 10 ký tự, gồm chữ và số."); return; }
    if (pw !== again) { setErr("Hai mật khẩu chưa giống nhau."); return; }
    setBusy(true);
    try { await resetPassword(token, pw); setDone(true); } catch (x) { setErr(friendly(x).message); } finally { setBusy(false); }
  }
  return (
    <AuthShell title="Đặt lại mật khẩu" subtitle="Chọn mật khẩu mới. Mọi thiết bị đang đăng nhập sẽ bị đăng xuất." footer={<Link href="/login" className="font-medium text-brand-text hover:underline">Về trang đăng nhập</Link>}>
      {!token ? <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">Thiếu mã trong liên kết. Hãy <Link href="/forgot-password" className="underline">yêu cầu liên kết mới</Link>.</p>
        : done ? <p role="status" className="rounded-md border border-line px-3 py-2 text-sm">Đã đặt lại mật khẩu. <Link href="/login" className="font-medium text-brand-text underline">Đăng nhập</Link></p> : (
        <form onSubmit={submit} noValidate className="space-y-4" aria-label="Đặt lại mật khẩu">
          {err && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{err}</p>}
          <Field label="Mật khẩu mới" htmlFor="password"><PasswordInput id="password" name="password" autoComplete="new-password" /></Field>
          <Field label="Nhập lại" htmlFor="again"><PasswordInput id="again" name="again" autoComplete="new-password" /></Field>
          <Button type="submit" className="w-full" loading={busy}>Đặt mật khẩu</Button>
        </form>
      )}
    </AuthShell>
  );
}
