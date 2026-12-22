"use client";
import { isLiveAccount, useAccount } from "@/lib/account";
import { usePaymentConfig } from "@/lib/api/payments";
import { LIVE_FALLBACK_NOTICE } from "@/features/payments/live-panel";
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
  const cfg = usePaymentConfig();
  return (
    <div role="note" aria-label="Chế độ thanh toán thử nghiệm" data-testid="live-bar" className="sticky top-0 z-30 flex min-h-9 items-center gap-2 bg-brand px-3 py-1 text-[11px] font-medium leading-4 text-on-brand sm:text-xs">
      <p><strong className="tracking-wide">LIVE (thanh toán thử nghiệm)</strong><span className="hidden sm:inline">. {cfg.data?.notice ?? LIVE_FALLBACK_NOTICE}.</span></p>
    </div>
  );
}
