"use client";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { AuthShell } from "@/features/auth/auth-shell";
import { PasswordInput } from "@/features/auth/password-input";
import { friendly } from "@/lib/api/problem";
import { resetPassword } from "@/lib/api/security";

export default function ResetPage() {
  const t = useTranslations("auth.reset");
  const [token, setToken] = useState(""), [busy, setBusy] = useState(false), [done, setDone] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => { setToken(new URLSearchParams(window.location.search).get("token") ?? ""); }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null);
    const f = new FormData(e.currentTarget), pw = String(f.get("password") ?? ""), again = String(f.get("again") ?? "");
    if (pw.length < 10) { setErr(t("short")); return; }
    if (pw !== again) { setErr(t("mismatch")); return; }
    setBusy(true);
    try { await resetPassword(token, pw); setDone(true); } catch (x) { setErr(friendly(x).message); } finally { setBusy(false); }
  }
  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")} footer={<Link href="/login" className="font-medium text-brand-text hover:underline">{t("toLogin")}</Link>}>
      {!token ? <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{t("missingToken")} <Link href="/forgot-password" className="underline">{t("requestNew")}</Link>.</p>
        : done ? <p role="status" className="rounded-md border border-line px-3 py-2 text-sm">{t("done")} <Link href="/login" className="font-medium text-brand-text underline">{t("login")}</Link></p> : (
        <form onSubmit={submit} noValidate className="space-y-4" aria-label={t("title")}>
          {err && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{err}</p>}
          <Field label={t("newPassword")} htmlFor="password"><PasswordInput id="password" name="password" autoComplete="new-password" /></Field>
          <Field label={t("again")} htmlFor="again"><PasswordInput id="again" name="again" autoComplete="new-password" /></Field>
          <Button type="submit" className="w-full" loading={busy}>{t("submit")}</Button>
        </form>
      )}
    </AuthShell>
  );
}
