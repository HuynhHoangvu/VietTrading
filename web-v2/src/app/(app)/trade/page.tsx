"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { useInstruments } from "@/lib/api/hooks";

/** /trade: chuyển tới hợp đồng đang hoạt động đầu tiên (hoặc mã đã xem gần nhất). */
export default function TradeIndex() {
  const q = useInstruments(), router = useRouter();
  const pick = q.data?.find((i) => i.symbol === localStorage.getItem("last-symbol") && i.status === "active") ?? q.data?.find((i) => i.status === "active");
  useEffect(() => { if (pick) router.replace(`/trade/${pick.symbol}`); }, [pick, router]);
  if (q.isPending) return <div className="p-4"><LoadingState /></div>;
  if (q.isError) return <div className="p-4"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></div>;
  return <div className="p-4">{!pick && <EmptyState title="Chưa có hợp đồng nào đang giao dịch" />}</div>;
}
