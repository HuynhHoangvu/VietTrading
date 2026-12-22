"use client";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { isDemoAccount, isLiveAccount, useAccount } from "@/lib/account";
import { useOpenDemo } from "@/lib/api/hooks";
import { friendly } from "@/lib/api/problem";
import { reloadMe } from "@/lib/auth/session";

/** Khách mới có tài khoản Live (0 USD). Thẻ này giới thiệu tài khoản demo để thử bằng tiền ảo; chỉ hiện khi khách chưa có demo. */
export function OpenDemoCard() {
  const { role, accounts, setAccountId } = useAccount(), toast = useToast(), m = useOpenDemo();
  if (role !== "client" || !accounts.some(isLiveAccount) || accounts.some(isDemoAccount)) return null;
  const go = () => m.mutate(undefined, {
    onSuccess: async (a) => { await reloadMe(); setAccountId(a.id); toast({ title: "Đã mở tài khoản demo", description: "Bấm Nhận tiền ảo trong Ví để có số dư thử giao dịch." }); },
    onError: (e) => toast({ title: "Chưa mở được tài khoản demo", description: friendly(e).message, tone: "error" }),
  });
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3" data-testid="open-demo">
      <div className="flex items-start gap-3">
        <FlaskConical className="mt-0.5 size-5 shrink-0 text-brand-text" aria-hidden />
        <div><h2 className="text-sm font-semibold">Muốn thử trước khi nạp tiền?</h2><p className="text-xs text-muted">Mở tài khoản demo để giao dịch bằng tiền ảo, không rủi ro. Tài khoản Live của bạn vẫn giữ nguyên.</p></div>
      </div>
      <Button variant="outline" onClick={go} loading={m.isPending}>Mở tài khoản demo</Button>
    </Card>
  );
}
