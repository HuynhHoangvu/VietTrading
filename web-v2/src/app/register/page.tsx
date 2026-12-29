"use client";
import { Check, Circle } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { AuthShell } from "@/features/auth/auth-shell";
import { GoogleButton, OrDivider } from "@/features/auth/google-button";
import { PasswordInput } from "@/features/auth/password-input";
import { passwordOk, passwordRules, strength } from "@/features/auth/password";
import { usePasswordText } from "@/features/auth/use-password-text";
import { friendly } from "@/lib/api/problem";
import { lookupReferral } from "@/lib/api/staff";
import { bootstrap, register, useSession } from "@/lib/auth/session";
import { homeFor, isAnyRole } from "@/lib/permissions";

export default function RegisterPage() {
  const router = useRouter(), s = useSession(), t = useTranslations("auth.register"), pt = usePasswordText();
  const [name, setName] = useState(""), [email, setEmail] = useState(""), [pw, setPw] = useState(""), [terms, setTerms] = useState(false);
  const [ref, setRef] = useState(""), [refInfo, setRefInfo] = useState<{ ok: boolean; kind: "format" | "valid" | "wrong"; name?: string } | null>(null);
  const refText = refInfo && (refInfo.kind === "valid" ? t("refValid", { name: refInfo.name ?? "" }) : refInfo.kind === "format" ? t("refFormat") : t("refWrong"));
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [fields, setFields] = useState<Record<string, string>>({});
  useEffect(() => { void bootstrap(); }, []);
  useEffect(() => { if (s.status === "authenticated") router.replace(homeFor(isAnyRole(s.user?.role) ? s.user.role : null)); }, [s, router]);
  useEffect(() => { const r = new URLSearchParams(window.location.search).get("ref"); if (r) setRef(r.trim().toUpperCase().slice(0, 12)); }, []);
  useEffect(() => {
    const c = ref.trim();
    if (!c) { setRefInfo(null); return; }
    if (!/^[A-Za-z0-9]{4,12}$/.test(c)) { setRefInfo({ ok: false, kind: "format" }); return; }
    let live = true;
    const t = setTimeout(() => { lookupReferral(c).then((n) => { if (live) setRefInfo(n ? { ok: true, kind: "valid", name: n } : { ok: false, kind: "wrong" }); }, () => { if (live) setRefInfo(null); }); }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [ref]);
  const rules = passwordRules(pw, email), sc = strength(pw, email);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fe: Record<string, string> = {}, em = email.trim();
    if (name.trim().length < 2) fe.full_name = t("nameRequired");
    if (!em) fe.email = t("emailRequired"); else if (!/^\S+@\S+\.\S+$/.test(em)) fe.email = t("emailInvalid");
    if (!pw) fe.password = t("passwordRequired"); else if (!passwordOk(pw, em)) fe.password = t("passwordWeak");
    if (ref.trim() && refInfo && !refInfo.ok) fe.referral_code = refText ?? "";
    if (!terms) fe.accept_terms = t("termsRequired");
    setFields(fe); setErr(null);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try { await register({ email: em, password: pw, full_name: name.trim(), accept_terms: true, ...(ref.trim() ? { referral_code: ref.trim().toUpperCase() } : {}) }); } catch (x) { const m = friendly(x); setErr(m.message); setFields(m.fields); } finally { setBusy(false); }
  }
  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")} footer={<>{t("haveAccount")} <Link href="/login" className="font-medium text-brand-text underline-offset-4 hover:underline">{t("login")}</Link></>}>
      {err && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{err}</p>}
      <GoogleButton />
      <OrDivider />
      <form method="post" onSubmit={submit} noValidate className="space-y-4" aria-label={t("title")}>
        <Field label={t("fullName")} htmlFor="full_name" error={fields.full_name}>
          <Input id="full_name" name="full_name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} invalid={!!fields.full_name} aria-describedby={fields.full_name ? "full_name-error" : undefined} />
        </Field>
        <Field label={t("email")} htmlFor="email" error={fields.email}>
          <Input id="email" name="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!fields.email} aria-describedby={fields.email ? "email-error" : undefined} />
        </Field>
        <Field label={t("password")} htmlFor="password" error={fields.password}>
          <PasswordInput id="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} invalid={!!fields.password} />
        </Field>
        <div aria-live="polite" className="space-y-2">
          <div className="flex items-center gap-2" aria-hidden={!pw}>
            <div className="flex flex-1 gap-1">{[1, 2, 3, 4].map((i) => <span key={i} className={`h-1 flex-1 rounded-full ${i <= sc ? (sc <= 2 ? "bg-down" : sc === 3 ? "bg-warn" : "bg-up") : "bg-line"}`} />)}</div>
            <span className="w-10 text-right text-xs text-muted">{pt.strength(sc)}</span>
          </div>
          <ul className="grid gap-1 text-xs text-muted" aria-label={pt.requirements}>
            {rules.map((r) => <li key={r.id} data-ok={r.ok} className={`flex items-center gap-1.5 ${r.ok ? "text-up" : ""}`}>{r.ok ? <Check className="size-3.5" aria-hidden /> : <Circle className="size-3.5" aria-hidden />}{pt.rule(r)}<span className="sr-only"> {r.ok ? pt.ok : pt.notOk}</span></li>)}
          </ul>
        </div>
        <Field label={t("referral")} htmlFor="referral_code" error={fields.referral_code}>
          <Input id="referral_code" name="referral_code" autoComplete="off" autoCapitalize="characters" maxLength={12} value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} invalid={!!fields.referral_code} />
        </Field>
        {refInfo && !fields.referral_code && <p role="status" className={`-mt-2 text-xs ${refInfo.ok ? "text-up" : "text-down"}`}>{refText}</p>}
        <div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 size-4" aria-invalid={!!fields.accept_terms || undefined} />
            <span>{t("terms")}</span></label>
          {fields.accept_terms && <p role="alert" className="mt-1 text-xs text-down">{fields.accept_terms}</p>}
        </div>
        <Button type="submit" className="w-full" loading={busy || s.status === "authenticated"}>{t("submit")}</Button>
      </form>
    </AuthShell>
  );
}
