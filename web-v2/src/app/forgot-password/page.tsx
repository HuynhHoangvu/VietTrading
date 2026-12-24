"use client";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { AuthShell } from "@/features/auth/auth-shell";
import { friendly } from "@/lib/api/problem";
import { forgotPassword } from "@/lib/api/security";

export default function ForgotPage() {
  const t = useTranslations("auth.forgot");
  const [busy, setBusy] = useState(false), [sent, setSent] = useState(false), [err, setErr] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null);
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) { setErr(t("emailInvalid")); return; }
    setBusy(true);
    try { await forgotPassword(email); setSent(true); } catch (x) { setErr(friendly(x).message); } finally { setBusy(false); }
  }
  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")} footer={<Link href="/login" className="font-medium text-brand-text hover:underline">{t("back")}</Link>}>
      {sent ? <p role="status" className="rounded-md border border-line px-3 py-2 text-sm">{t("sent")}</p> : (
        <form onSubmit={submit} noValidate className="space-y-4" aria-label={t("title")}>
          {err && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{err}</p>}
          <Field label={t("email")} htmlFor="email"><Input id="email" name="email" type="email" autoComplete="username" inputMode="email" /></Field>
          <Button type="submit" className="w-full" loading={busy}>{t("submit")}</Button>
        </form>
      )}
    </AuthShell>
  );
}
