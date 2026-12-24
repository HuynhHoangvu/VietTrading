"use client";
import { useTranslations } from "next-intl";
import { isLiveAccount, useAccount } from "@/lib/account";
import { usePaymentConfig } from "@/lib/api/payments";
import { liveFallbackNotice } from "@/features/payments/live-panel";
import { useSession } from "@/lib/auth/session";

/** Chỉ tài khoản Live có thanh nhãn (nói rõ là thanh toán thử nghiệm). Tài khoản demo không có thanh (người dùng yêu cầu bỏ). */
export function DemoBar() {
  const { status } = useSession();
  const { account } = useAccount();
  if (status === "authenticated" && isLiveAccount(account)) return <LiveBar />;
  return null;
}

/** Thanh cho tài khoản Live: màu thương hiệu (khác thanh DEMO vàng), nhãn nói rõ là thanh toán thử nghiệm, không phải sàn thật. */
function LiveBar() {
  const cfg = usePaymentConfig(), t = useTranslations("shell");
  return (
    <div role="note" aria-label={t("liveBar")} data-testid="live-bar" className="sticky top-0 z-30 flex min-h-9 items-center gap-2 bg-brand px-3 py-1 text-[11px] font-medium leading-4 text-on-brand sm:text-xs">
      <p><strong className="tracking-wide">{t("liveBarTitle")}</strong><span className="hidden sm:inline">. {cfg.data?.notice ?? liveFallbackNotice()}.</span></p>
    </div>
  );
}
