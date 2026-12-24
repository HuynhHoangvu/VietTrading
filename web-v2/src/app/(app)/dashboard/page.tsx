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
import { tr } from "@/i18n/runtime";

export default function Dashboard() {
  const { user, account } = useAccount();
  const ins = useInstruments();
  const first = ins.data?.find((i) => i.status === "active");
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="text-xl font-bold">{tr("ui.dashboard.page.xinChao", { full_name: user?.full_name })}</h1><p className="text-sm text-muted">{isLiveAccount(account) ? tr("ui.dashboard.page.taiKhoanLiveThanh") : tr("ui.dashboard.page.taiKhoanDemo")} {tr("ui.dashboard.page.moiSoLieuLa", { id: account?.id })}</p></div>
        <div className="flex gap-2"><Button asChild variant="outline"><Link href="/wallet">{isLiveAccount(account) ? tr("ui.dashboard.page.napTien") : tr("ui.dashboard.page.vi")}</Link></Button><Button asChild><Link href={first ? `/trade/${first.symbol}` : "/markets"}>{tr("ui.dashboard.page.datLenh")}</Link></Button></div>
      </div>
      <AccountCard poll title={`${isLiveAccount(account) ? tr("ui.dashboard.page.taiKhoanLive") : tr("ui.dashboard.page.taiKhoanDemo")} #${account?.id ?? ""}`} />
      <OpenDemoCard />
      <Card>
        <h2 className="mb-3 text-sm font-semibold">{tr("ui.dashboard.page.viTheDangMo")}</h2>
        <OpenPositionsTable compact />
      </Card>
      <NewsPanel />
      {ins.data && <p className="text-xs text-muted">{tr("ui.dashboard.page.hopDongKyHan", { length: ins.data.length })} {fmtDate([...ins.data].map((i) => i.expiry_date).filter(Boolean).sort()[0] ?? null)}.</p>}
    </div>
  );
}
