"use client";
import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";

/** Ô mật khẩu có nút hiện/ẩn. Nút nằm ngoài thứ tự nhập thông thường chỉ khi cần: vẫn focus được bằng Tab. */
export function PasswordInput({ id, invalid, ...p }: { id: string; invalid?: boolean } & Omit<ComponentProps<typeof Input>, "type" | "id">) {
  const [show, setShow] = useState(false), t = useTranslations("auth.password");
  return (
    <div className="relative">
      <Input id={id} name={id} type={show ? "text" : "password"} className="pr-12" invalid={invalid} aria-describedby={invalid ? `${id}-error` : undefined} {...p} />
      <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? t("hide") : t("show")} aria-pressed={show} className="absolute right-0 top-0 inline-flex size-11 items-center justify-center text-muted md:size-10">
        {show ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
      </button>
    </div>
  );
}
