"use client";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthShell } from "@/features/auth/auth-shell";
import { friendly } from "@/lib/api/problem";
import { verifyEmail } from "@/lib/api/security";

/** Mở từ liên kết trong thư: xác minh email hiện tại hoặc xác nhận email mới. */
export default function VerifyEmailPage() {
  const t = useTranslations("auth.verify");
  const [state, setState] = useState<"loading" | "ok" | "err">("loading"), [msg, setMsg] = useState("");
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    if (!token) { setState("err"); setMsg(t("missingToken")); return; }
    verifyEmail(token).then(() => setState("ok")).catch((x) => { setState("err"); setMsg(friendly(x).message); });
  }, [t]);
  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")} footer={<Link href="/login" className="font-medium text-brand-text hover:underline">{t("toLogin")}</Link>}>
      {state === "loading" && <p role="status" className="text-sm text-muted">{t("loading")}</p>}
      {state === "ok" && <p role="status" className="rounded-md border border-line px-3 py-2 text-sm">{t("ok")}</p>}
      {state === "err" && <p role="alert" className="rounded-md border border-down px-3 py-2 text-sm">{msg}</p>}
    </AuthShell>
  );
}
