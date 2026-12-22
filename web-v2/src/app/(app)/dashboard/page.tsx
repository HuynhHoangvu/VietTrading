"use client";
import Link from "next/link";
import { AccountCard } from "@/features/account/summary-card";
import { OpenDemoCard } from "@/features/account/open-demo";
import { NewsPanel } from "@/features/news/panel";
import { OpenPositionsTable } from "@/features/trade/tables";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isLiveAccount, useAccount } from "@/lib/account";
import { useInstruments } from "@/lib/api/hooks";
import { fmtDate } from "@/lib/format";

export default function Dashboard() {
  const { user, account } = useAccount();
  const ins = useInstruments();
  const first = ins.data?.find((i) => i.status === "active");
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="text-xl font-bold">Xin chào, {user?.full_name}</h1><p className="text-sm text-muted">{isLiveAccount(account) ? "Tài khoản Live (thanh toán thử nghiệm)" : "Tài khoản demo"} #{account?.id}. Mọi số liệu là mô phỏng.</p></div>
        <div className="flex gap-2"><Button asChild variant="outline"><Link href="/wallet">{isLiveAccount(account) ? "Nạp tiền" : "Ví"}</Link></Button><Button asChild><Link href={first ? `/trade/${first.symbol}` : "/markets"}>Đặt lệnh</Link></Button></div>
      </div>
      <AccountCard poll title={`${isLiveAccount(account) ? "Tài khoản Live" : "Tài khoản demo"} #${account?.id ?? ""}`} />
      <OpenDemoCard />
      <Card>
        <h2 className="mb-3 text-sm font-semibold">Vị thế đang mở</h2>
        <OpenPositionsTable compact />
      </Card>
      <NewsPanel />
      {ins.data && <p className="text-xs text-muted">{ins.data.length} hợp đồng. Kỳ hạn gần nhất đáo hạn {fmtDate([...ins.data].map((i) => i.expiry_date).filter(Boolean).sort()[0] ?? null)}.</p>}
    </div>
  );
}
