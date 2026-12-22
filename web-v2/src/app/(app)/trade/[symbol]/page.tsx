import { Suspense } from "react";
import { Terminal } from "@/features/trade/terminal";

export default async function Page({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  return <Suspense><Terminal symbol={decodeURIComponent(symbol).toUpperCase()} /></Suspense>;
}
