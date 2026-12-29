"use client";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { AuthShell } from "@/features/auth/auth-shell";
import { GoogleButton, OrDivider } from "@/features/auth/google-button";
import { PasswordInput } from "@/features/auth/password-input";
import { friendly } from "@/lib/api/problem";
import { bootstrap, demoLogin, login, loginWithCode, useSession } from "@/lib/auth/session";
import { DEMO_ENTRY } from "@/lib/config";
import { homeFor, isAnyRole } from "@/lib/permissions";

export default function LoginPage() {
  const router = useRouter(), s = useSession(), t = useTranslations("auth.login");
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [fields, setFields] = useState<Record<string, string>>({});
  const [google, setGoogle] = useState(false), [mfa, setMfa] = useState<string | null>(null);
  useEffect(() => { void bootstrap(); }, []);
  useEffect(() => { if (s.status === "authenticated") router.replace(next() ?? homeFor(isAnyRole(s.user?.role) ? s.user.role : null)); }, [s, router]);
  useEffect(() => { // kết quả đăng nhập Google: callback chuyển về /login?google=1 hoặc ?error=<mã>
    const q = new URLSearchParams(window.location.search), e = q.get("error");
    setGoogle(q.get("google") === "1");
    if (e) setErr(friendly({ status: 400, code: e }).message);
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), email = String(f.get("email") ?? "").trim(), password = String(f.get("password") ?? "");
    const fe: Record<string, string> = {};
    if (!email) fe.email = t("emailRequired"); else if (!/^\S+@\S+\.\S+$/.test(email)) fe.email = t("emailInvalid");
    if (!password) fe.password = t("passwordRequired"); else if (password.length < 8) fe.password = t("passwordShort");
    setFields(fe); setErr(null);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try { const r = await login(email, password); if ("mfaToken" in r) setMfa(r.mfaToken); } catch (x) { const m = friendly(x); setErr(m.message); setFields(m.fields); } finally { setBusy(false); }
  }
  async function enter(role: "client" | "ib" | "manager" | "admin") {
    setErr(null); setBusy(true);
    try { await demoLogin(role); } catch (x) { setErr(friendly(x).message); setBusy(false); }
  }
  async function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null);
    const code = String(new FormData(e.currentTarget).get("code") ?? "").trim();
    if (code.length < 6) { setErr(t("mfaShort")); return; }
    setBusy(true);
    try { await loginWithCode(mfa as string, code); } catch (x) { const m = friendly(x); setErr(m.message); if (/mfa_expired/.test(String((x as { code?: string }).code))) setMfa(null); } finally { setBusy(false); }
  }
  if (mfa) return (
    <AuthShell title={t("mfaTitle")} subtitle={t("mfaSubtitle")} footer={<button type="button" className="font-medium text-brand-text hover:underline" onClick={() => { setMfa(null); setErr(null); }}>{t("back")}</button>}>
      {err && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{err}</p>}
      <form onSubmit={submitCode} noValidate className="space-y-4" aria-label={t("mfaTitle")}>
        <Field label={t("mfaCode")} htmlFor="code"><Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={20} /></Field>
        <Button type="submit" className="w-full" loading={busy || s.status === "authenticated"}>{t("mfaConfirm")}</Button>
      </form>
    </AuthShell>
  );
  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")} footer={<>{t("noAccount")} <Link href="/register" className="font-medium text-brand-text underline-offset-4 hover:underline">{t("register")}</Link></>}>
      {err && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{err}</p>}
      {google && !err && <p role="status" className="rounded-md border border-line px-3 py-2 text-sm text-muted">{t("googleBusy")}</p>}
      <GoogleButton />
      <OrDivider />
      <form method="post" onSubmit={submit} noValidate className="space-y-4" aria-label={t("title")}>
        <Field label={t("email")} htmlFor="email" error={fields.email}>
          <Input id="email" name="email" type="email" autoComplete="username" inputMode="email" invalid={!!fields.email} aria-describedby={fields.email ? "email-error" : undefined} />
        </Field>
        <Field label={t("password")} htmlFor="password" error={fields.password}>
          <PasswordInput id="password" autoComplete="current-password" invalid={!!fields.password} />
        </Field>
        <p className="-mt-2 text-right text-sm"><Link href="/forgot-password" className="text-brand-text hover:underline">{t("forgot")}</Link></p>
        <Button type="submit" className="w-full" loading={busy || s.status === "authenticated"}>{t("submit")}</Button>
      </form>
      {DEMO_ENTRY && <section aria-label={t("demoTitle")} className="space-y-2 border-t border-line pt-4">
        <h2 className="text-sm font-semibold">{t("demoTitle")}</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" data-testid="demo-client" onClick={() => void enter("client")} disabled={busy} className="rounded-md border border-line p-3 text-left hover:border-brand-text disabled:opacity-60"><span className="block text-sm font-semibold">{t("demo.client.title")}</span><span className="block text-xs text-muted">{t("demo.client.text")}</span></button>
          <button type="button" data-testid="demo-ib" onClick={() => void enter("ib")} disabled={busy} className="rounded-md border border-line p-3 text-left hover:border-brand-text disabled:opacity-60"><span className="block text-sm font-semibold">{t("demo.ib.title")}</span><span className="block text-xs text-muted">{t("demo.ib.text")}</span></button>
          <button type="button" data-testid="demo-manager" onClick={() => void enter("manager")} disabled={busy} className="rounded-md border border-line p-3 text-left hover:border-brand-text disabled:opacity-60"><span className="block text-sm font-semibold">{t("demo.manager.title")}</span><span className="block text-xs text-muted">{t("demo.manager.text")}</span></button>
          <button type="button" data-testid="demo-admin" onClick={() => void enter("admin")} disabled={busy} className="rounded-md border border-line p-3 text-left hover:border-brand-text disabled:opacity-60"><span className="block text-sm font-semibold">{t("demo.admin.title")}</span><span className="block text-xs text-muted">{t("demo.admin.text")}</span></button>
        </div>
      </section>}
    </AuthShell>
  );
}
/** Địa chỉ cần quay lại sau đăng nhập (chỉ đường dẫn nội bộ, chống chuyển hướng ra ngoài). */
function next(): string | null { const n = new URLSearchParams(window.location.search).get("next"); return n && n.startsWith("/") && !n.startsWith("//") ? n : null; }
