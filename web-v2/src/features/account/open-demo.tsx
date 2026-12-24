"use client";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { isDemoAccount, isLiveAccount, useAccount } from "@/lib/account";
import { useOpenDemo } from "@/lib/api/hooks";
import { friendly } from "@/lib/api/problem";
import { reloadMe } from "@/lib/auth/session";
import { tr } from "@/i18n/runtime";

/** Khách mới có tài khoản Live (0 USD). Thẻ này giới thiệu tài khoản demo để thử bằng tiền ảo; chỉ hiện khi khách chưa có demo. */
export function OpenDemoCard() {
  const { role, accounts, setAccountId } = useAccount(), toast = useToast(), m = useOpenDemo();
  if (role !== "client" || !accounts.some(isLiveAccount) || accounts.some(isDemoAccount)) return null;
  const go = () => m.mutate(undefined, {
    onSuccess: async (a) => { await reloadMe(); setAccountId(a.id); toast({ title: tr("ui.account.openDemo.daMoTaiKhoan"), description: tr("ui.account.openDemo.bamNhanTienAo") }); },
    onError: (e) => toast({ title: tr("ui.account.openDemo.chuaMoDuocTai"), description: friendly(e).message, tone: "error" }),
  });
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3" data-testid="open-demo">
      <div className="flex items-start gap-3">
        <FlaskConical className="mt-0.5 size-5 shrink-0 text-brand-text" aria-hidden />
        <div><h2 className="text-sm font-semibold">{tr("ui.account.openDemo.muonThuTruocKhi")}</h2><p className="text-xs text-muted">{tr("ui.account.openDemo.moTaiKhoanDemo")}</p></div>
      </div>
      <Button variant="outline" onClick={go} loading={m.isPending}>{tr("ui.account.openDemo.moTaiKhoanDemo2")}</Button>
    </Card>
  );
}
